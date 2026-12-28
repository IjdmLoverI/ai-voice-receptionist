import net from "node:net";
import { DateTime } from "luxon";
import WebSocket from "ws";
import { afterEach, describe, expect, it } from "vitest";
import { Agent } from "@/core/agent/agent";
import { LocalCalendar } from "@/core/adapters/calendar";
import { OutboxSms } from "@/core/adapters/sms";
import { demoBusinessSettings } from "@/core/demo/business";
import { DemoBrain } from "@/core/dialog/policy";
import { MemoryStore, emptyDb } from "@/core/store/store";
import { createToolbox } from "@/core/tools/handlers";
import { InProcessAgentClient, type AgentClient } from "@/gateway/agent-client";
import { createGateway, type Gateway } from "@/gateway/server";
import { simulateCall, type SimulatedLine } from "@/gateway/simulator";
import { ScriptedStt, ToneTts } from "@/gateway/speech/demo";
import { RecordingCallControl, computeSignature } from "@/gateway/twilio";

const AUTH_TOKEN = "test-auth-token-not-a-secret";
const NOW = DateTime.fromISO("2026-11-07T10:00", { zone: "America/Los_Angeles" });

const LINES: SimulatedLine[] = [
  { text: "Hi, I'd like to book a beard trim" },
  { text: "Whatever is the first available" },
  { text: "The first one please", bargeIn: true },
  { text: "Yes" },
  { text: "Riley Morgan" },
  { text: "Yes please" },
  { text: "No, that's all, thanks" },
];

let gateway: Gateway | undefined;

afterEach(async () => {
  await gateway?.close();
  gateway = undefined;
});

async function setup(lines: SimulatedLine[], patch: (agent: AgentClient) => Partial<AgentClient> = () => ({})) {
  const store = new MemoryStore(emptyDb(demoBusinessSettings(), NOW.toUTC().toISO()!));
  const now = () => NOW;
  const toolbox = createToolbox({ store, sms: new OutboxSms(), calendar: new LocalCalendar(), now });
  const agent = new Agent({ store, toolbox, brain: new DemoBrain(), now });
  const client = new InProcessAgentClient(agent);
  const callControl = new RecordingCallControl();
  gateway = createGateway({
    port: 0,
    authToken: AUTH_TOKEN,
    session: {
      agent: {
        start: (input) => client.start(input),
        turn: (id, input) => client.turn(id, input),
        hangup: (id, metrics) => client.hangup(id, metrics),
        ...patch(client),
      },
      stt: new ScriptedStt(lines.map((l) => l.text)),
      tts: new ToneTts(),
      callControl,
      channel: "simulated",
    },
  });
  const port = await gateway.listen();
  return { store, callControl, url: `http://localhost:${port}` };
}

/** Sends a raw request line, because fetch refuses to build a malformed one. Resolves when the gateway closes the socket. */
function sendRaw(url: string, request: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = net.connect(Number(new URL(url).port), "localhost", () => socket.write(request));
    let answer = "";
    socket.on("data", (data) => (answer += data.toString()));
    socket.on("close", () => resolve(answer));
    socket.on("error", reject);
  });
}

describe("Twilio Media Streams session (simulated end to end)", () => {
  it("books an appointment over μ-law audio, handles barge-in and hangs up", async () => {
    const { store, callControl, url } = await setup(LINES);
    const result = await simulateCall({ gatewayUrl: url, authToken: AUTH_TOKEN, from: "+15035550190", to: "+15035550100", lines: LINES });

    expect(result.twiml).toMatch(/<Connect><Stream url="ws:\/\/localhost:\d+\/twilio\/media">/);
    expect(result.twiml).toContain('<Parameter name="from" value="+15035550190"/>');
    expect(result.mediaFrames).toBeGreaterThan(50);
    expect(result.clears).toBeGreaterThanOrEqual(1);
    expect(result.closedByGateway).toBe(true);
    expect(callControl.actions).toEqual([{ action: "hangup", callSid: result.callSid }]);

    const db = await store.read((d) => d);
    expect(db.appointments).toHaveLength(1);
    expect(db.appointments[0]).toMatchObject({ customerName: "Riley Morgan", customerPhone: "+15035550190", serviceId: "beard" });
    expect(db.outbox[0]).toMatchObject({ kind: "confirmation", to: "+15035550190" });

    const call = db.calls[0]!;
    expect(call).toMatchObject({ channel: "simulated", from: "+15035550190", providerCallId: result.callSid, status: "completed", outcome: "booked" });
    expect(call.turns.filter((t) => t.role === "caller").map((t) => t.text)).toEqual(LINES.map((l) => l.text));
    const interrupted = call.turns.find((t) => t.interrupted);
    expect(interrupted?.text).toMatch(/Which would you like/);
    expect(interrupted!.heardText!.length).toBeLessThan(interrupted!.text.length);
    const measured = call.turns.filter((t) => t.role === "agent" && t.latency?.ttsStartMs !== undefined && t.latency.roundTripMs !== undefined);
    expect(measured.length).toBeGreaterThan(2);
  }, 30_000);

  it("apologises for a failed turn and carries on with the call", async () => {
    let turns = 0;
    const { store, callControl, url } = await setup(LINES, (agent) => ({
      turn: (id, input) => (++turns === 1 ? Promise.reject(new Error("HTTP 502")) : agent.turn(id, input)),
    }));
    const lines = [{ text: "Hello?" }, { text: "What are your hours on Saturday?" }, { text: "No, that's all, thanks" }];
    const result = await simulateCall({ gatewayUrl: url, authToken: AUTH_TOKEN, from: "+15035550190", to: "+15035550100", lines });
    expect(result.marks.length).toBeGreaterThanOrEqual(3);
    expect(await store.read((d) => d.calls[0]!.turns.some((t) => t.role === "caller"))).toBe(true);
    expect(callControl.actions).toEqual([]);
  }, 30_000);

  it("hangs up after two failed turns in a row", async () => {
    const { callControl, url } = await setup(LINES, () => ({ turn: () => Promise.reject(new Error("HTTP 502")) }));
    const result = await simulateCall({ gatewayUrl: url, authToken: AUTH_TOKEN, from: "+15035550190", to: "+15035550100", lines: LINES });
    expect(result.closedByGateway).toBe(true);
    expect(callControl.actions).toEqual([{ action: "hangup", callSid: result.callSid }]);
  }, 30_000);

  it("ignores what the caller adds while the goodbye is playing", async () => {
    let turns = 0;
    const lines: SimulatedLine[] = [{ text: "Goodbye" }, { text: "Bye bye", bargeIn: true }];
    const { callControl, url } = await setup(lines, (agent) => ({
      turn: (id, input) => {
        turns++;
        return agent.turn(id, input);
      },
    }));
    const result = await simulateCall({ gatewayUrl: url, authToken: AUTH_TOKEN, from: "+15035550190", to: "+15035550100", lines });
    expect(turns).toBe(1);
    expect(result.marks).toHaveLength(2);
    expect(callControl.actions).toEqual([{ action: "hangup", callSid: result.callSid }]);
  }, 30_000);

  it("survives malformed request targets", async () => {
    const { url } = await setup([]);
    expect(await sendRaw(url, "GET // HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n")).toMatch(/^HTTP\/1\.1 500/);
    const upgrade = "Connection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==";
    expect(await sendRaw(url, `GET // HTTP/1.1\r\nHost: x\r\n${upgrade}\r\n\r\n`)).toBe("");
    expect((await fetch(`${url}/health`)).status).toBe(200);
  });

  it("rejects an unsigned or wrongly signed voice webhook", async () => {
    const { url } = await setup([]);
    const params = { CallSid: "CA1", From: "+15035550190" };
    const unsigned = await fetch(`${url}/twilio/voice`, { method: "POST", body: new URLSearchParams(params) });
    expect(unsigned.status).toBe(403);
    const wrong = await fetch(`${url}/twilio/voice`, {
      method: "POST",
      headers: { "X-Twilio-Signature": computeSignature("other-token", `${url}/twilio/voice`, params) },
      body: new URLSearchParams(params),
    });
    expect(wrong.status).toBe(403);
    const signed = await fetch(`${url}/twilio/voice`, {
      method: "POST",
      headers: { "X-Twilio-Signature": computeSignature(AUTH_TOKEN, `${url}/twilio/voice`, params) },
      body: new URLSearchParams(params),
    });
    expect(signed.status).toBe(200);
    expect(await signed.text()).toContain('<Parameter name="callSid" value="CA1"/>');
  });

  it("closes a media stream that has no valid token", async () => {
    const { store, url } = await setup([]);
    const ws = new WebSocket(`${url.replace("http", "ws")}/twilio/media`);
    await new Promise((r) => ws.once("open", r));
    const closed = new Promise((r) => ws.once("close", r));
    ws.send(JSON.stringify({ event: "start", streamSid: "MZ1", start: { streamSid: "MZ1", callSid: "CA1", customParameters: { token: "forged" } } }));
    await closed;
    expect(await store.read((d) => d.calls.length)).toBe(0);
  });
});
