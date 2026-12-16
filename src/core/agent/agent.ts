import { randomUUID } from "node:crypto";
import type { DateTime } from "luxon";
import { classifyOutcome, scoreSentiment, summarizeCall } from "../analysis/analysis";
import type { CallControl, CallRecord, Channel, CallStatus, ToolEvent, Turn, TurnLatency } from "../domain/types";
import { isoInstant } from "../scheduling/time";
import type { Store } from "../store/store";
import type { Toolbox, ToolOutput } from "../tools/handlers";
import type { Brain, BrainContext } from "./brain";

export interface AgentDeps {
  store: Store;
  toolbox: Toolbox;
  brain: Brain;
  now: () => DateTime;
  onError?: (scope: string, error: unknown) => void;
}

export interface StartCallInput {
  channel: Channel;
  from?: string;
  providerCallId?: string;
}

export interface ClientMetrics {
  turnId: string;
  sttMs?: number;
  roundTripMs?: number;
  ttsStartMs?: number;
}

export interface TurnInput {
  text: string;
  /** The agent turn the caller talked over, and how much of it they heard. */
  interruption?: { turnId: string; heardChars: number };
  metrics?: ClientMetrics;
}

export interface TurnResult {
  call: CallRecord;
  callerTurn: Turn;
  agentTurn: Turn;
  events: ToolEvent[];
  control?: CallControl;
  ended: boolean;
}

export class CallNotFoundError extends Error {}
export class CallEndedError extends Error {}

const MAX_CALLER_TURNS = 40;
const turnLocks = new Map<string, Promise<unknown>>();

/** Serialises turns per call: a fast double-submit must not run the brain twice on the same state. */
function withCallLock<T>(callId: string, fn: () => Promise<T>): Promise<T> {
  const prev = turnLocks.get(callId) ?? Promise.resolve();
  const next = prev.then(fn, fn);
  const tail = next.catch(() => undefined);
  turnLocks.set(callId, tail);
  void tail.then(() => {
    if (turnLocks.get(callId) === tail) turnLocks.delete(callId);
  });
  return next;
}

function applyMetrics(call: CallRecord, metrics?: ClientMetrics): void {
  if (!metrics) return;
  const turn = call.turns.find((t) => t.id === metrics.turnId && t.role === "agent");
  if (!turn) return;
  const clamp = (v?: number) => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v < 120_000 ? Math.round(v) : undefined);
  turn.latency = {
    ...(turn.latency ?? { understandMs: 0, toolsMs: 0, totalMs: 0 }),
    ...(clamp(metrics.sttMs) !== undefined ? { sttMs: clamp(metrics.sttMs) } : {}),
    ...(clamp(metrics.roundTripMs) !== undefined ? { roundTripMs: clamp(metrics.roundTripMs) } : {}),
    ...(clamp(metrics.ttsStartMs) !== undefined ? { ttsStartMs: clamp(metrics.ttsStartMs) } : {}),
  };
}

/** Transport-independent call handling: the browser page and the Twilio gateway both drive this. */
export class Agent {
  constructor(private readonly deps: AgentDeps) {}

  get brainKind() {
    return this.deps.brain.kind;
  }

  private async loadCall(callId: string): Promise<CallRecord> {
    const call = await this.deps.store.read((db) => db.calls.find((c) => c.id === callId));
    if (!call) throw new CallNotFoundError(`Call ${callId} not found`);
    return call;
  }

  private async saveCall(call: CallRecord): Promise<void> {
    await this.deps.store.update((db) => {
      const i = db.calls.findIndex((c) => c.id === call.id);
      if (i === -1) db.calls.unshift(call);
      else db.calls[i] = call;
    });
  }

  private context(call: CallRecord, settings: BrainContext["settings"], agentTurnId: string, sink: ToolSink): BrainContext {
    return {
      settings,
      now: this.deps.now().setZone(settings.business.timeZone),
      channel: call.channel,
      callerPhone: call.channel === "web" ? undefined : call.from,
      callTool: async (name, input) => {
        const started = performance.now();
        const outcome = await this.deps.toolbox.run(name, input, { callId: call.id, callerPhone: call.from });
        const durationMs = Math.round((performance.now() - started) * 10) / 10;
        sink.toolsMs += durationMs;
        sink.events.push({
          id: randomUUID(),
          turnId: agentTurnId,
          name,
          input,
          output: outcome.output,
          ok: outcome.output.ok,
          at: isoInstant(this.deps.now()),
          durationMs,
        });
        if (outcome.control) sink.control = outcome.control;
        if (outcome.appointmentId) sink.appointmentIds.add(outcome.appointmentId);
        return outcome.output as ToolOutput;
      },
    };
  }

  async startCall(input: StartCallInput): Promise<{ call: CallRecord; greeting: Turn }> {
    const settings = await this.deps.store.read((db) => db.settings);
    const now = isoInstant(this.deps.now());
    const call: CallRecord = {
      id: randomUUID(),
      channel: input.channel,
      brain: this.deps.brain.kind,
      from: input.from,
      providerCallId: input.providerCallId,
      startedAt: now,
      lastActivityAt: now,
      status: "active",
      turns: [],
      events: [],
      appointmentIds: [],
      state: undefined,
    };
    const greetingId = randomUUID();
    const sink = newSink();
    const started = performance.now();
    const reply = await this.deps.brain.greet(this.context(call, settings, greetingId, sink));
    const greeting: Turn = {
      id: greetingId,
      role: "agent",
      text: reply.text,
      at: now,
      latency: { understandMs: reply.understandMs ?? 0, toolsMs: 0, totalMs: Math.round(performance.now() - started) },
    };
    call.turns.push(greeting);
    call.state = reply.state;
    await this.saveCall(call);
    return { call, greeting };
  }

  handleTurn(callId: string, input: TurnInput): Promise<TurnResult> {
    return withCallLock(callId, () => this.runTurn(callId, input));
  }

  private async runTurn(callId: string, input: TurnInput): Promise<TurnResult> {
    const started = performance.now();
    const call = await this.loadCall(callId);
    if (call.status !== "active") throw new CallEndedError(`Call ${callId} has ended`);
    const settings = await this.deps.store.read((db) => db.settings);

    applyMetrics(call, input.metrics);
    let interruption: BrainContext["interruption"];
    if (input.interruption) {
      const turn = call.turns.find((t) => t.id === input.interruption!.turnId && t.role === "agent");
      if (turn) {
        const heard = turn.text.slice(0, Math.max(0, Math.min(turn.text.length, input.interruption.heardChars))).trim();
        turn.interrupted = true;
        turn.heardText = heard;
        interruption = { heardText: heard, fullText: turn.text };
      }
    }

    const nowIso = isoInstant(this.deps.now());
    const callerTurn: Turn = { id: randomUUID(), role: "caller", text: input.text.trim().slice(0, 2000), at: nowIso };
    call.turns.push(callerTurn);

    const agentTurnId = randomUUID();
    const sink = newSink();
    const ctx = { ...this.context(call, settings, agentTurnId, sink), interruption };
    let text: string;
    let understandMs: number | undefined;
    const callerTurns = call.turns.filter((t) => t.role === "caller").length;
    if (callerTurns > MAX_CALLER_TURNS) {
      await ctx.callTool("end_call", { reason: "call too long" });
      text = "I'm sorry, we've been at this a while. Please call back, or I can have the team reach out to you. Goodbye for now.";
    } else {
      try {
        const reply = await this.deps.brain.respond(ctx, call.state, callerTurn.text);
        text = reply.text;
        understandMs = reply.understandMs;
        call.state = reply.state;
      } catch (error) {
        this.deps.onError?.("brain", error);
        text = "Sorry, I'm having trouble on my end. I can take a message, or connect you with the front desk.";
      }
    }

    const totalMs = Math.round(performance.now() - started);
    const latency: TurnLatency = {
      understandMs: Math.round(understandMs ?? Math.max(0, totalMs - sink.toolsMs)),
      toolsMs: Math.round(sink.toolsMs),
      totalMs,
    };
    const agentTurn: Turn = { id: agentTurnId, role: "agent", text, at: isoInstant(this.deps.now()), latency };
    call.turns.push(agentTurn);
    call.events.push(...sink.events);
    for (const id of sink.appointmentIds) if (!call.appointmentIds.includes(id)) call.appointmentIds.push(id);
    call.lastActivityAt = agentTurn.at;

    if (sink.control) {
      call.control = sink.control;
      await this.finalize(call, sink.control.action === "transfer" ? "transferred" : "completed");
    }
    await this.saveCall(call);
    return { call, callerTurn, agentTurn, events: sink.events, control: sink.control, ended: call.status !== "active" };
  }

  /** Caller hung up (or the transport closed). Idempotent. */
  endCall(callId: string, metrics?: ClientMetrics): Promise<CallRecord> {
    return withCallLock(callId, async () => {
      const call = await this.loadCall(callId);
      applyMetrics(call, metrics);
      if (call.status === "active") await this.finalize(call, call.turns.some((t) => t.role === "caller") ? "completed" : "abandoned");
      await this.saveCall(call);
      return call;
    });
  }

  private async finalize(call: CallRecord, status: CallStatus): Promise<void> {
    const end = this.deps.now();
    call.status = status;
    call.endedAt = isoInstant(end);
    call.durationSec = Math.max(1, Math.round((end.toMillis() - Date.parse(call.startedAt)) / 1000));
    call.outcome = classifyOutcome(call);
    const sentiment = scoreSentiment(call.turns.filter((t) => t.role === "caller").map((t) => t.text));
    call.sentiment = sentiment.label;
    call.sentimentScore = sentiment.score;
    call.summary = summarizeCall(call);
    if (this.deps.brain.summarize && call.turns.length > 2) {
      try {
        const transcript = call.turns.map((t) => `${t.role === "agent" ? "Agent" : "Caller"}: ${t.text}`).join("\n");
        call.summary = (await this.deps.brain.summarize(transcript)) || call.summary;
      } catch (error) {
        this.deps.onError?.("summary", error);
      }
    }
  }
}

interface ToolSink {
  events: ToolEvent[];
  toolsMs: number;
  control?: CallControl;
  appointmentIds: Set<string>;
}

function newSink(): ToolSink {
  return { events: [], toolsMs: 0, appointmentIds: new Set() };
}

/** Marks calls with no activity for a while as abandoned (a closed tab never sends hang-up). */
export function sweepStaleCalls(calls: CallRecord[], now: DateTime, idleMinutes = 15): CallRecord[] {
  const cutoff = now.toMillis() - idleMinutes * 60_000;
  const changed: CallRecord[] = [];
  for (const call of calls) {
    if (call.status === "active" && Date.parse(call.lastActivityAt) < cutoff) {
      call.status = call.turns.some((t) => t.role === "caller") ? "completed" : "abandoned";
      call.endedAt = call.lastActivityAt;
      call.durationSec = Math.max(1, Math.round((Date.parse(call.lastActivityAt) - Date.parse(call.startedAt)) / 1000));
      call.outcome = classifyOutcome(call);
      const s = scoreSentiment(call.turns.filter((t) => t.role === "caller").map((t) => t.text));
      call.sentiment = s.label;
      call.sentimentScore = s.score;
      call.summary = summarizeCall(call);
      changed.push(call);
    }
  }
  return changed;
}
