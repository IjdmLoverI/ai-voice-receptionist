import { randomUUID } from "node:crypto";
import WebSocket from "ws";
import { FRAME_BYTES, concat, durationMs, silence, toFrames, tone } from "./audio/mulaw";
import { computeSignature } from "./twilio";

export interface SimulatedLine {
  /** What the caller says. The gateway's ScriptedStt holds the same text; only audio crosses the wire. */
  text: string;
  /** Start talking as soon as the agent starts its reply, to exercise barge-in. */
  bargeIn?: boolean;
}

export interface SimulateOptions {
  gatewayUrl: string;
  authToken?: string;
  from: string;
  to: string;
  lines: SimulatedLine[];
  /** Pause between 20 ms frames; 0 sends as fast as possible. */
  frameDelayMs?: number;
  /** How fast simulated playback runs compared to real time (0.05 = 20x faster). */
  playbackSpeed?: number;
  log?: (line: string) => void;
}

export interface SimulateResult {
  callSid: string;
  streamSid: string;
  twiml: string;
  mediaFrames: number;
  marks: string[];
  clears: number;
  closedByGateway: boolean;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Plays the Twilio side of a call: signs and posts the voice webhook, opens the
 * Media Streams socket from the returned TwiML, streams synthetic μ-law speech
 * and echoes playback marks. No real phone call is placed.
 */
export async function simulateCall(options: SimulateOptions): Promise<SimulateResult> {
  const log = options.log ?? (() => {});
  const callSid = `CA${randomUUID().replace(/-/g, "")}`;
  const streamSid = `MZ${randomUUID().replace(/-/g, "")}`;
  const webhook = `${options.gatewayUrl.replace(/\/$/, "")}/twilio/voice`;
  const params = { AccountSid: "ACsimulated", CallSid: callSid, From: options.from, To: options.to, CallStatus: "ringing", Direction: "inbound" };
  const headers: Record<string, string> = { "Content-Type": "application/x-www-form-urlencoded" };
  if (options.authToken) headers["X-Twilio-Signature"] = computeSignature(options.authToken, webhook, params);

  const res = await fetch(webhook, { method: "POST", headers, body: new URLSearchParams(params) });
  const twiml = await res.text();
  if (!res.ok) throw new Error(`voice webhook returned ${res.status}: ${twiml}`);
  const streamUrl = twiml.match(/<Stream url="([^"]+)"/)?.[1]?.replace(/&amp;/g, "&");
  if (!streamUrl) throw new Error(`no <Stream> in TwiML: ${twiml}`);
  const customParameters = Object.fromEntries([...twiml.matchAll(/<Parameter name="([^"]+)" value="([^"]*)"\/>/g)].map((m) => [m[1]!, m[2]!]));

  const ws = new WebSocket(streamUrl);
  await new Promise<void>((resolve, reject) => {
    ws.once("open", () => resolve());
    ws.once("error", reject);
  });

  const result: SimulateResult = { callSid, streamSid, twiml, mediaFrames: 0, marks: [], clears: 0, closedByGateway: false };
  let pendingAudioBytes = 0;
  let agentSpeaking = false;
  let marksSeen = 0;
  const markTimers = new Set<ReturnType<typeof setTimeout>>();
  const speed = options.playbackSpeed ?? 0.05;
  const closed = new Promise<void>((resolve) =>
    ws.on("close", () => {
      result.closedByGateway = true;
      resolve();
    }),
  );

  const send = (payload: unknown) => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify(payload));

  ws.on("message", (data) => {
    const msg = JSON.parse(data.toString()) as { event: string; mark?: { name: string } };
    if (msg.event === "media") {
      result.mediaFrames++;
      pendingAudioBytes += FRAME_BYTES;
      agentSpeaking = true;
    } else if (msg.event === "mark" && msg.mark) {
      const name = msg.mark.name;
      // Twilio echoes a mark once the audio queued before it has played.
      const wait = durationMs(pendingAudioBytes) * speed;
      pendingAudioBytes = 0;
      const timer = setTimeout(() => {
        markTimers.delete(timer);
        result.marks.push(name);
        send({ event: "mark", sequenceNumber: "0", streamSid, mark: { name } });
        agentSpeaking = false;
        marksSeen++;
      }, wait);
      markTimers.add(timer);
    } else if (msg.event === "clear") {
      result.clears++;
      // Cleared audio never plays, so its marks are dropped here.
      for (const timer of markTimers) clearTimeout(timer);
      markTimers.clear();
      pendingAudioBytes = 0;
      agentSpeaking = false;
    }
  });

  send({ event: "connected", protocol: "Call", version: "1.0.0" });
  send({
    event: "start",
    sequenceNumber: "1",
    streamSid,
    start: {
      accountSid: "ACsimulated",
      streamSid,
      callSid,
      tracks: ["inbound"],
      customParameters,
      mediaFormat: { encoding: "audio/x-mulaw", sampleRate: 8000, channels: 1 },
    },
  });

  let seq = 2;
  const speak = async (text: string) => {
    const words = text.split(/\s+/).length;
    const audio = concat([tone(210, Math.min(4000, 120 + words * 110), 7000), silence(500)]);
    for (const frame of toFrames(audio)) {
      if (ws.readyState !== WebSocket.OPEN) return;
      send({ event: "media", sequenceNumber: String(seq++), streamSid, media: { track: "inbound", payload: Buffer.from(frame).toString("base64") } });
      if (options.frameDelayMs) await sleep(options.frameDelayMs);
    }
  };

  const until = async (done: () => boolean, timeoutMs = 20_000) => {
    for (let waited = 0; waited < timeoutMs && !done() && ws.readyState === WebSocket.OPEN; waited += 5) await sleep(5);
  };

  await until(() => marksSeen > 0); // the greeting has played
  for (const [i, line] of options.lines.entries()) {
    if (ws.readyState !== WebSocket.OPEN) break;
    const before = marksSeen;
    agentSpeaking = false;
    log(`caller: ${line.text}`);
    await speak(line.text);
    // Either let the reply play out, or cut in as soon as it starts.
    if (options.lines[i + 1]?.bargeIn) await until(() => agentSpeaking);
    else await until(() => marksSeen > before);
  }

  await Promise.race([closed, sleep(5000)]);
  if (ws.readyState === WebSocket.OPEN) {
    send({ event: "stop", sequenceNumber: String(seq++), streamSid, stop: { accountSid: "ACsimulated", callSid } });
    ws.close();
    await closed;
    result.closedByGateway = false;
  }
  return result;
}
