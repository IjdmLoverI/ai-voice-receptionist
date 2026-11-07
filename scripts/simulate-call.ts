/**
 * A full phone call without a phone: a fake Twilio caller talks to a real gateway
 * (signed webhook, Media Streams socket, μ-law frames, marks, barge-in). The call
 * lands in the dashboard if the web app is running on APP_URL, otherwise in the
 * local data store. Nothing is sent to Twilio. Usage: npm run simulate:call
 */
import { randomBytes } from "node:crypto";
import { HttpAgentClient, InProcessAgentClient, type AgentClient } from "../src/gateway/agent-client";
import { createGateway } from "../src/gateway/server";
import { simulateCall, type SimulatedLine } from "../src/gateway/simulator";
import { ScriptedStt, ToneTts } from "../src/gateway/speech/demo";
import { RecordingCallControl } from "../src/gateway/twilio";
import { createRuntime } from "../src/core/runtime";

const LINES: SimulatedLine[] = [
  { text: "Hi, I'd like to book a beard trim" },
  { text: "Whatever is the first available" },
  { text: "The first one please", bargeIn: true },
  { text: "Yes" },
  { text: "Riley Morgan" },
  { text: "Yes please" },
  { text: "No, that's all, thanks" },
];

const appUrl = process.env.APP_URL ?? "http://localhost:3204";

async function pickAgent(): Promise<{ agent: AgentClient; where: string }> {
  try {
    const res = await fetch(`${appUrl}/api/health`, { signal: AbortSignal.timeout(3000) });
    // A production server (next start) also needs the same GATEWAY_TOKEN in both processes.
    if (res.ok) return { agent: new HttpAgentClient({ baseUrl: appUrl, token: process.env.GATEWAY_TOKEN }), where: appUrl };
  } catch {
    // The web app isn't running; write straight to the local store instead.
  }
  // The demo brain keeps simulations deterministic and free.
  const runtime = createRuntime({ env: { ...process.env, LLM_PROVIDER: "demo" } });
  return { agent: new InProcessAgentClient(runtime.agent), where: "local data store (start `npm run dev` to watch it in the dashboard)" };
}

async function main() {
  const { agent, where } = await pickAgent();
  const authToken = process.env.TWILIO_AUTH_TOKEN ?? `sim-${randomBytes(12).toString("hex")}`;
  const callControl = new RecordingCallControl();
  let callId: string | undefined;
  const gateway = createGateway({
    port: Number(process.env.GATEWAY_PORT ?? 3214),
    log: (m) => console.log(`  ${m}`),
    authToken,
    session: {
      agent: {
        start: async (input) => {
          const r = await agent.start({ ...input, channel: "simulated" });
          callId = r.callId;
          return r;
        },
        turn: (id, input) => agent.turn(id, input),
        hangup: (id, metrics) => agent.hangup(id, metrics),
      },
      stt: new ScriptedStt(LINES.map((l) => l.text)),
      tts: new ToneTts(),
      callControl,
      channel: "simulated",
      log: (m) => console.log(`  ${m}`),
    },
  });
  const port = await gateway.listen();
  console.log(`Simulated Twilio call -> gateway on :${port} -> agent at ${where}\n`);

  const result = await simulateCall({
    gatewayUrl: `http://localhost:${port}`,
    authToken,
    from: "+15035550190",
    to: "+15035550100",
    lines: LINES,
    frameDelayMs: 1,
  });
  await gateway.close();

  console.log(`\nAgent audio frames: ${result.mediaFrames}, marks played: ${result.marks.length}, barge-in clears: ${result.clears}`);
  console.log(`Call control: ${JSON.stringify(callControl.actions)}`);
  if (callId && where.startsWith("http")) console.log(`Transcript: ${appUrl}/calls/${callId}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
