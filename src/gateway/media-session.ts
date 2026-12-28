import { randomUUID } from "node:crypto";
import type { ClientMetrics } from "../core/agent/agent";
import type { Turn } from "../core/domain/types";
import type { AgentClient, AgentTurnResult } from "./agent-client";
import { FRAME_BYTES, durationMs, rms } from "./audio/mulaw";
import { EnergyVad, type VadOptions } from "./audio/vad";
import type { SttProvider, SttStream, TtsProvider } from "./speech/types";
import { verifyStreamToken, type CallControl } from "./twilio";

export interface MediaSessionDeps {
  agent: AgentClient;
  stt: SttProvider;
  tts: TtsProvider;
  callControl: CallControl;
  /** Twilio auth token; when set, the stream must carry the token from our signed webhook. */
  authToken?: string;
  channel?: "phone" | "simulated";
  vad?: VadOptions;
  now?: () => number;
  log?: (message: string) => void;
  /** Called once the session is over (stream stopped or socket closed). */
  onClosed?: (summary: { callId?: string; callSid?: string }) => void;
}

interface Outgoing {
  send(data: string): void;
  close(): void;
}

interface Speaking {
  turnId: string;
  text: string;
  startedAt: number;
  bytes: number;
  done: boolean;
  abort: AbortController;
  fallback?: ReturnType<typeof setTimeout>;
}

interface TwilioMessage {
  event: string;
  streamSid?: string;
  start?: { streamSid: string; callSid: string; customParameters?: Record<string, string> };
  media?: { track?: string; payload: string };
  mark?: { name: string };
  dtmf?: { digit: string };
}

const TURN_FAILED = "Sorry, I'm having trouble on my end. Could you say that again?";
const TURN_FAILED_TWICE = "I'm sorry, we're having technical trouble. Please call back in a few minutes. Goodbye.";

/**
 * One Twilio Media Streams connection: caller audio -> STT -> agent -> TTS -> audio back,
 * with barge-in (clear the queued audio when the caller talks over the agent).
 */
export class MediaSession {
  private streamSid?: string;
  private callSid?: string;
  private callId?: string;
  private stt?: SttStream;
  private readonly vad: EnergyVad;
  private readonly vadThreshold: number;
  private speaking?: Speaking;
  private interruption?: { turnId: string; heardChars: number };
  private metrics?: ClientMetrics;
  private lastVoiceAt = 0;
  private busy = false;
  private queued: string[] = [];
  private failedTurns = 0;
  private afterPlayback?: () => Promise<void>;
  /** The last line of the call is being spoken; anything the caller adds is not a new turn. */
  private ending = false;
  private closed = false;
  private readonly now: () => number;

  constructor(
    private readonly socket: Outgoing,
    private readonly deps: MediaSessionDeps,
  ) {
    this.vad = new EnergyVad(deps.vad);
    this.vadThreshold = deps.vad?.threshold ?? 900;
    this.now = deps.now ?? (() => performance.now());
  }

  get id(): string | undefined {
    return this.callId;
  }

  private log(message: string) {
    this.deps.log?.(`[${this.callSid ?? "pending"}] ${message}`);
  }

  private sendJson(payload: unknown) {
    if (!this.closed) this.socket.send(JSON.stringify(payload));
  }

  async handleMessage(raw: string): Promise<void> {
    let msg: TwilioMessage;
    try {
      msg = JSON.parse(raw) as TwilioMessage;
    } catch {
      return;
    }
    switch (msg.event) {
      case "start":
        await this.onStart(msg);
        break;
      case "media":
        if (msg.media && msg.media.track !== "outbound") this.onMedia(Buffer.from(msg.media.payload, "base64"));
        break;
      case "mark":
        if (msg.mark) this.onMark(msg.mark.name);
        break;
      case "dtmf":
        // Pressing 0 is the classic "operator" shortcut.
        if (msg.dtmf?.digit === "0") this.enqueue("I'd like to speak to a person, please.");
        break;
      case "stop":
        await this.shutdown();
        break;
    }
  }

  private async onStart(msg: TwilioMessage) {
    const start = msg.start!;
    this.streamSid = start.streamSid ?? msg.streamSid;
    this.callSid = start.callSid;
    const params = start.customParameters ?? {};
    if (this.deps.authToken && !verifyStreamToken(this.deps.authToken, start.callSid, params.token)) {
      this.log("rejected a stream without a valid token");
      this.closed = true;
      this.socket.close();
      return;
    }
    this.stt = this.deps.stt.start({
      onFinal: (text) => this.onFinal(text),
      onSpeechStarted: () => this.bargeIn("stt"),
      onError: (error) => this.log(`stt error: ${error.message}`),
    });
    let started: Awaited<ReturnType<AgentClient["start"]>>;
    try {
      started = await this.deps.agent.start({ channel: this.deps.channel ?? "phone", from: params.from, providerCallId: start.callSid });
    } catch (error) {
      // Without an agent there is nothing to say; end the stream so Twilio hangs up instead of holding silence.
      this.log(`could not start the call: ${(error as Error).message}`);
      await this.shutdown();
      return;
    }
    const { callId, greeting } = started;
    this.callId = callId;
    this.metrics = { turnId: greeting.id };
    this.log(`call ${callId} started`);
    void this.say(greeting, this.now());
  }

  private onMedia(audio: Uint8Array) {
    this.stt?.write(audio);
    for (let i = 0; i < audio.length; i += FRAME_BYTES) {
      if (rms(audio.subarray(i, i + FRAME_BYTES)) >= this.vadThreshold) this.lastVoiceAt = this.now();
    }
    if (this.vad.push(audio) === "start") this.bargeIn("vad");
  }

  private onMark(name: string) {
    if (this.speaking?.turnId !== name) return;
    this.playbackFinished();
  }

  private playbackFinished() {
    if (this.speaking?.fallback) clearTimeout(this.speaking.fallback);
    this.speaking = undefined;
    const next = this.afterPlayback;
    this.afterPlayback = undefined;
    if (next) void next();
  }

  private onFinal(text: string) {
    this.enqueue(text);
  }

  private enqueue(text: string) {
    this.queued.push(text);
    if (!this.busy) void this.drain();
  }

  private async drain() {
    if (!this.callId || this.closed) return;
    this.busy = true;
    try {
      while (this.queued.length && !this.closed && !this.ending) {
        const text = this.queued.splice(0).join(" ");
        await this.runTurn(text);
      }
    } finally {
      this.busy = false;
    }
  }

  private async runTurn(text: string) {
    const sttMs = this.lastVoiceAt ? Math.round(this.now() - this.lastVoiceAt) : undefined;
    const interruption = this.interruption;
    this.interruption = undefined;
    const metrics = this.metrics;
    this.metrics = undefined;
    const sentAt = this.now();
    let result: AgentTurnResult;
    try {
      result = await this.deps.agent.turn(this.callId!, { text, interruption, metrics });
    } catch (error) {
      this.log(`turn failed: ${(error as Error).message}`);
      await this.turnFailed();
      return;
    }
    this.failedTurns = 0;
    const receivedAt = this.now();
    this.metrics = { turnId: result.agentTurn.id, sttMs, roundTripMs: Math.round(receivedAt - sentAt) };
    this.log(`caller: ${text} | agent: ${result.agentTurn.text}`);

    if (result.control?.action === "transfer" && result.control.transferTo) {
      const to = result.control.transferTo;
      this.finishAfterPlayback(async () => {
        await this.deps.callControl.transfer(this.callSid!, to).catch((e: Error) => this.log(`transfer failed: ${e.message}`));
      });
    } else if (result.ended) {
      this.hangupAfterPlayback();
    }
    await this.say(result.agentTurn, receivedAt);
  }

  /** The agent could not answer: apologise once, and end the call if the next turn fails too. */
  private async turnFailed() {
    if (this.closed) return;
    this.failedTurns += 1;
    const last = this.failedTurns > 1;
    if (last) this.hangupAfterPlayback();
    await this.say({ id: randomUUID(), text: last ? TURN_FAILED_TWICE : TURN_FAILED }, this.now());
  }

  private hangupAfterPlayback() {
    this.finishAfterPlayback(async () => {
      await this.deps.callControl.hangup(this.callSid!).catch((e: Error) => this.log(`hangup failed: ${e.message}`));
    });
  }

  private finishAfterPlayback(action: () => Promise<void>) {
    this.ending = true;
    this.afterPlayback = async () => {
      await action();
      await this.shutdown();
    };
  }

  private async say(turn: Pick<Turn, "id" | "text">, receivedAt: number) {
    this.speaking?.abort.abort();
    const speaking: Speaking = { turnId: turn.id, text: turn.text, startedAt: 0, bytes: 0, done: false, abort: new AbortController() };
    this.speaking = speaking;
    let carry = new Uint8Array(0);
    const sendFrame = (frame: Uint8Array) => {
      this.sendJson({ event: "media", streamSid: this.streamSid, media: { payload: Buffer.from(frame).toString("base64") } });
      speaking.bytes += frame.length;
    };
    try {
      for await (const chunk of this.deps.tts.synthesize(turn.text, speaking.abort.signal)) {
        if (speaking.abort.signal.aborted || this.speaking !== speaking) return;
        if (!speaking.startedAt) {
          speaking.startedAt = this.now();
          if (this.metrics?.turnId === turn.id) this.metrics.ttsStartMs = Math.round(speaking.startedAt - receivedAt);
        }
        const data = new Uint8Array(carry.length + chunk.length);
        data.set(carry);
        data.set(chunk, carry.length);
        let i = 0;
        for (; i + FRAME_BYTES <= data.length; i += FRAME_BYTES) sendFrame(data.subarray(i, i + FRAME_BYTES));
        carry = data.slice(i);
      }
    } catch (error) {
      if (!speaking.abort.signal.aborted) this.log(`tts error: ${(error as Error).message}`);
      if (this.speaking !== speaking) return;
    }
    if (this.speaking !== speaking || speaking.abort.signal.aborted) return;
    if (carry.length) {
      const last = new Uint8Array(FRAME_BYTES).fill(0xff);
      last.set(carry);
      sendFrame(last);
    }
    speaking.done = true;
    this.sendJson({ event: "mark", streamSid: this.streamSid, mark: { name: turn.id } });
    // If Twilio never echoes the mark (dropped stream), still move on.
    speaking.fallback = setTimeout(() => {
      if (this.speaking === speaking) this.playbackFinished();
    }, durationMs(speaking.bytes) + 3000);
    speaking.fallback.unref?.();
  }

  /** The caller talked over the agent: drop the queued audio and remember how much was heard. */
  private bargeIn(source: "vad" | "stt") {
    const s = this.speaking;
    if (!s || !s.startedAt || this.afterPlayback) return;
    const playedMs = this.now() - s.startedAt;
    const totalMs = s.done ? durationMs(s.bytes) : Math.max(durationMs(s.bytes), s.text.length * 65);
    const heardChars = Math.round(s.text.length * Math.min(1, playedMs / Math.max(1, totalMs)));
    if (heardChars >= s.text.length) return;
    s.abort.abort();
    if (s.fallback) clearTimeout(s.fallback);
    this.speaking = undefined;
    this.interruption = { turnId: s.turnId, heardChars };
    this.sendJson({ event: "clear", streamSid: this.streamSid });
    this.log(`barge-in (${source}) after ${heardChars}/${s.text.length} chars`);
  }

  /** Stream stopped or socket closed: finish the call record exactly once. */
  async shutdown(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.speaking?.abort.abort();
    if (this.speaking?.fallback) clearTimeout(this.speaking.fallback);
    this.stt?.close();
    if (this.callId) {
      await this.deps.agent.hangup(this.callId, this.metrics).catch((e: Error) => this.log(`hangup report failed: ${e.message}`));
    }
    this.socket.close();
    this.deps.onClosed?.({ callId: this.callId, callSid: this.callSid });
  }
}
