import type { BusinessSettings } from "../domain/types";
import { receptionistInstructions } from "../llm/prompt";
import { TOOL_SPECS, type ToolSpec } from "../tools/specs";

export interface ExportOptions {
  /** Public base URL of this app, e.g. https://receptionist.example.com */
  appUrl: string;
  /** Placeholder or value for the shared tool secret. Exports never embed the real one by default. */
  toolSecret?: string;
  voiceId?: string;
}

const SECRET_PLACEHOLDER = "<TOOLS_SECRET>";
const PLATFORM_TOOLS = new Set(["transfer_call", "end_call"]);

function serverTools(): ToolSpec[] {
  return TOOL_SPECS.filter((t) => !PLATFORM_TOOLS.has(t.name));
}

/** Platform prompt: the same instructions, with a note on what the platform injects. */
function platformPrompt(settings: BusinessSettings): string {
  return `${receptionistInstructions(settings)}

Today's date and time are provided by the platform at call time; ask for the day if unsure. The caller's number may be available as caller ID; confirm it before using it.`;
}

const WAIT_MESSAGES: Record<string, string> = {
  check_availability: "Let me check the calendar.",
  book_appointment: "Booking that for you now.",
  reschedule_appointment: "One moment while I move that.",
  cancel_appointment: "One moment.",
  find_appointments: "Let me look that up.",
};

/**
 * A Vapi assistant: the receptionist prompt, the business tools pointing at this
 * app's Vapi webhook, and Vapi's built-in transfer and end-call tools.
 */
export function buildVapiAssistant(settings: BusinessSettings, options: ExportOptions) {
  const url = `${options.appUrl.replace(/\/$/, "")}/api/integrations/vapi/tools`;
  const b = settings.business;
  return {
    name: `${b.name} receptionist`,
    firstMessage: settings.greeting,
    firstMessageMode: "assistant-speaks-first",
    model: {
      provider: "anthropic",
      model: "claude-opus-5-5",
      messages: [{ role: "system", content: platformPrompt(settings) }],
      tools: [
        ...serverTools().map((t) => ({
          type: "function",
          function: { name: t.name, description: t.description, parameters: t.parameters },
          server: { url, secret: options.toolSecret ?? SECRET_PLACEHOLDER },
          ...(WAIT_MESSAGES[t.name] ? { messages: [{ type: "request-start", content: WAIT_MESSAGES[t.name] }] } : {}),
        })),
        {
          type: "transferCall",
          function: { name: "transfer_call", description: TOOL_SPECS.find((t) => t.name === "transfer_call")!.description },
          destinations: [{ type: "number", number: b.transferNumber, message: "Connecting you to the front desk now." }],
        },
        { type: "endCall", function: { name: "end_call", description: TOOL_SPECS.find((t) => t.name === "end_call")!.description } },
      ],
    },
    voice: { provider: "11labs", voiceId: options.voiceId || settings.voice.phoneVoiceId || "<ELEVENLABS_VOICE_ID>" },
    transcriber: { provider: "deepgram", model: "nova-3", language: "en" },
    endCallMessage: `Thanks for calling ${b.name}. Goodbye!`,
    metadata: { source: "ai-voice-receptionist", business: b.name, timeZone: b.timeZone },
  };
}

/**
 * A Retell LLM (create it first) and an agent that uses it. Business tools are
 * Retell custom functions posting to this app; transfer and end-call are built in.
 */
export function buildRetellAgent(settings: BusinessSettings, options: ExportOptions) {
  const base = `${options.appUrl.replace(/\/$/, "")}/api/integrations/retell/tools`;
  const b = settings.business;
  return {
    llm: {
      model: "gpt-4.1",
      general_prompt: platformPrompt(settings),
      begin_message: settings.greeting,
      general_tools: [
        { type: "end_call", name: "end_call", description: TOOL_SPECS.find((t) => t.name === "end_call")!.description },
        {
          type: "transfer_call",
          name: "transfer_call",
          description: TOOL_SPECS.find((t) => t.name === "transfer_call")!.description,
          transfer_destination: { type: "predefined", number: b.transferNumber },
        },
        ...serverTools().map((t) => ({
          type: "custom",
          name: t.name,
          description: t.description,
          url: `${base}/${t.name}`,
          headers: { "X-Tool-Secret": options.toolSecret ?? SECRET_PLACEHOLDER },
          parameters: t.parameters,
          speak_during_execution: Boolean(WAIT_MESSAGES[t.name]),
          ...(WAIT_MESSAGES[t.name] ? { execution_message_description: WAIT_MESSAGES[t.name] } : {}),
          speak_after_execution: true,
        })),
      ],
    },
    agent: {
      agent_name: `${b.name} receptionist`,
      voice_id: options.voiceId || "<RETELL_VOICE_ID>",
      language: "en-US",
      response_engine: { type: "retell-llm", llm_id: "<llm_id returned when you create the LLM above>" },
    },
  };
}
