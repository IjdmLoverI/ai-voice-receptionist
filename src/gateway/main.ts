/**
 * Telephony gateway entry point: `npm run gateway`. Twilio's voice webhook and
 * Media Streams socket on GATEWAY_PORT (3214); every turn goes to the web app at APP_URL.
 */
import { HttpAgentClient } from "./agent-client";
import { createGateway } from "./server";
import { DeepgramStt } from "./speech/deepgram";
import { ScriptedStt, ToneTts } from "./speech/demo";
import { ElevenLabsTts } from "./speech/elevenlabs";
import type { SttProvider, TtsProvider } from "./speech/types";
import { RecordingCallControl, TwilioCallControl, type CallControl } from "./twilio";

const env = process.env;
const log = (message: string) => console.log(`[gateway] ${message}`);

const stt: SttProvider = env.DEEPGRAM_API_KEY
  ? new DeepgramStt({ apiKey: env.DEEPGRAM_API_KEY, model: env.DEEPGRAM_MODEL })
  : new ScriptedStt([]);
const tts: TtsProvider =
  env.ELEVENLABS_API_KEY && env.ELEVENLABS_VOICE_ID
    ? new ElevenLabsTts({ apiKey: env.ELEVENLABS_API_KEY, voiceId: env.ELEVENLABS_VOICE_ID, model: env.ELEVENLABS_MODEL })
    : new ToneTts();
const callControl: CallControl =
  env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN
    ? new TwilioCallControl({ accountSid: env.TWILIO_ACCOUNT_SID, authToken: env.TWILIO_AUTH_TOKEN })
    : new RecordingCallControl();

if (stt.name === "scripted") log("No DEEPGRAM_API_KEY: real callers can't be understood. Use `npm run simulate:call` for a local demo.");
if (!env.TWILIO_AUTH_TOKEN) log("No TWILIO_AUTH_TOKEN: webhooks are accepted unsigned (local development only).");

const gateway = createGateway({
  port: Number(env.GATEWAY_PORT ?? 3214),
  publicUrl: env.GATEWAY_PUBLIC_URL,
  authToken: env.TWILIO_AUTH_TOKEN,
  allowUnsigned: !env.TWILIO_AUTH_TOKEN && env.NODE_ENV !== "production",
  session: {
    agent: new HttpAgentClient({ baseUrl: env.APP_URL ?? "http://localhost:3204", token: env.GATEWAY_TOKEN }),
    stt,
    tts,
    callControl,
    channel: "phone",
    log,
  },
  log,
});

const port = await gateway.listen();
log(`listening on :${port} (stt=${stt.name}, tts=${tts.name}, calls=${callControl.name})`);
log(`Twilio voice webhook: ${env.GATEWAY_PUBLIC_URL ?? `http://localhost:${port}`}/twilio/voice`);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    log("shutting down");
    void gateway.close().then(() => process.exit(0));
  });
}
