import path from "node:path";
import { DateTime } from "luxon";
import { Agent } from "./agent/agent";
import type { Brain } from "./agent/brain";
import type { Channel } from "./domain/types";
import { GoogleCalendar, LocalCalendar, type CalendarSync } from "./adapters/calendar";
import { OutboxSms, TwilioSms, type SmsSender } from "./adapters/sms";
import { demoBusinessSettings } from "./demo/business";
import { DemoBrain } from "./dialog/policy";
import { AnthropicBrain, DEFAULT_ANTHROPIC_MODEL, type Effort } from "./llm/anthropic";
import { DEFAULT_OPENAI_MODEL, OpenAiBrain } from "./llm/openai";
import { JsonFileStore, emptyDb, type Store } from "./store/store";
import { createToolbox, type Toolbox } from "./tools/handlers";

type Env = Record<string, string | undefined>;

export type LlmProvider = "demo" | "anthropic" | "openai";

export interface IntegrationStatus {
  id: string;
  label: string;
  mode: "demo" | "live";
  detail: string;
}

const EFFORTS: Effort[] = ["low", "medium", "high", "xhigh", "max"];

export function llmProvider(env: Env): LlmProvider {
  const wanted = env.LLM_PROVIDER?.toLowerCase();
  if (wanted === "demo") return "demo";
  if (wanted === "anthropic") return env.ANTHROPIC_API_KEY ? "anthropic" : "demo";
  if (wanted === "openai") return env.OPENAI_API_KEY ? "openai" : "demo";
  if (env.ANTHROPIC_API_KEY) return "anthropic";
  if (env.OPENAI_API_KEY) return "openai";
  return "demo";
}

export function createBrain(env: Env): Brain {
  const provider = llmProvider(env);
  if (provider === "anthropic") {
    const effort = EFFORTS.find((e) => e === env.LLM_EFFORT) ?? "low";
    return new AnthropicBrain({ apiKey: env.ANTHROPIC_API_KEY, model: env.LLM_MODEL || DEFAULT_ANTHROPIC_MODEL, effort });
  }
  if (provider === "openai") return new OpenAiBrain({ apiKey: env.OPENAI_API_KEY, model: env.LLM_MODEL || DEFAULT_OPENAI_MODEL });
  return new DemoBrain();
}

function twilioReady(env: Env): boolean {
  return Boolean(env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN && env.TWILIO_PHONE_NUMBER);
}

export function createSms(env: Env): SmsSender {
  if (env.SMS_PROVIDER !== "outbox" && twilioReady(env)) {
    return new TwilioSms({ accountSid: env.TWILIO_ACCOUNT_SID!, authToken: env.TWILIO_AUTH_TOKEN!, from: env.TWILIO_PHONE_NUMBER! });
  }
  return new OutboxSms();
}

function googleReady(env: Env): boolean {
  return Boolean(env.GOOGLE_CALENDAR_ID && env.GOOGLE_SERVICE_ACCOUNT_EMAIL && env.GOOGLE_SERVICE_ACCOUNT_KEY);
}

export function createCalendar(env: Env): CalendarSync {
  if (googleReady(env)) {
    return new GoogleCalendar({
      calendarId: env.GOOGLE_CALENDAR_ID!,
      clientEmail: env.GOOGLE_SERVICE_ACCOUNT_EMAIL!,
      privateKey: env.GOOGLE_SERVICE_ACCOUNT_KEY!,
    });
  }
  return new LocalCalendar();
}

/** What runs for real and what is simulated, for the settings page. Never includes secret values. */
export function describeIntegrations(env: Env): IntegrationStatus[] {
  const provider = llmProvider(env);
  const model = env.LLM_MODEL || (provider === "openai" ? DEFAULT_OPENAI_MODEL : DEFAULT_ANTHROPIC_MODEL);
  return [
    {
      id: "llm",
      label: "Conversation brain",
      mode: provider === "demo" ? "demo" : "live",
      detail: provider === "demo" ? "Deterministic NLU and dialog policy (no API key)" : `${provider === "anthropic" ? "Anthropic" : "OpenAI"} · ${model}`,
    },
    {
      id: "sms",
      label: "SMS confirmations",
      mode: createSms(env).provider === "twilio" ? "live" : "demo",
      detail: createSms(env).provider === "twilio" ? `Twilio from ${env.TWILIO_PHONE_NUMBER}` : "Local outbox (nothing is sent)",
    },
    {
      id: "calendar",
      label: "Calendar",
      mode: googleReady(env) ? "live" : "demo",
      detail: googleReady(env) ? "Google Calendar mirror" : "Local calendar (this dashboard)",
    },
    {
      id: "telephony",
      label: "Phone line",
      mode: twilioReady(env) && env.GATEWAY_PUBLIC_URL ? "live" : "demo",
      detail: twilioReady(env) && env.GATEWAY_PUBLIC_URL ? `Twilio Media Streams via ${env.GATEWAY_PUBLIC_URL}` : "Browser calls and the local call simulator",
    },
    {
      id: "speech",
      label: "Phone speech",
      mode: env.DEEPGRAM_API_KEY && env.ELEVENLABS_API_KEY ? "live" : "demo",
      detail: env.DEEPGRAM_API_KEY && env.ELEVENLABS_API_KEY ? "Deepgram STT + ElevenLabs TTS" : "Scripted STT + tone TTS for simulations",
    },
  ];
}

export interface Runtime {
  store: Store;
  toolbox: Toolbox;
  agent: Agent;
  /** Browser calls are open to anyone, so they stay on the demo brain and the SMS outbox unless WEB_CALLS_LIVE=true. */
  agentFor(channel: Channel): Agent;
  now: () => DateTime;
}

export function dataDir(env: Env): string {
  if (env.DATA_DIR) return path.resolve(env.DATA_DIR);
  // Serverless hosts only allow writes under /tmp; the demo data is rebuilt on a cold start there.
  if (env.VERCEL) return "/tmp/voice-receptionist";
  return path.resolve(".data");
}

export function createRuntime(options: { env?: Env; store?: Store; now?: () => DateTime; brain?: Brain } = {}): Runtime {
  const env = options.env ?? process.env;
  const now = options.now ?? (() => DateTime.now());
  const store =
    options.store ?? new JsonFileStore(path.join(dataDir(env), "store.json"), () => emptyDb(demoBusinessSettings(), now().toUTC().toISO()!));
  const onError = (scope: string, error: unknown) => console.error(`[receptionist:${scope}]`, error);
  const calendar = createCalendar(env);
  const toolbox = createToolbox({ store, sms: createSms(env), calendar, now, onError });
  const agent = new Agent({ store, toolbox, brain: options.brain ?? createBrain(env), now, onError });
  const webAgent =
    env.WEB_CALLS_LIVE === "true"
      ? agent
      : new Agent({ store, toolbox: createToolbox({ store, sms: new OutboxSms(), calendar, now, onError }), brain: new DemoBrain(), now, onError });
  return { store, toolbox, agent, agentFor: (channel) => (channel === "web" ? webAgent : agent), now };
}
