import OpenAI from "openai";
import type { Brain, BrainContext, BrainReply } from "../agent/brain";
import { TOOL_SPECS } from "../tools/specs";
import { SUMMARY_PROMPT, callContext, fallbackReply, interruptionNote, receptionistInstructions } from "./prompt";

export interface OpenAiBrainOptions {
  client?: OpenAI;
  apiKey?: string;
  model?: string;
  maxToolSteps?: number;
}

type Message = OpenAI.Chat.Completions.ChatCompletionMessageParam;

interface OpenAiState {
  history: Message[];
}

export const DEFAULT_OPENAI_MODEL = "gpt-5";
const CONTROL_TOOLS = new Set(["end_call", "transfer_call"]);

function openAiTools(): OpenAI.Chat.Completions.ChatCompletionTool[] {
  return TOOL_SPECS.map((t) => ({
    type: "function" as const,
    function: { name: t.name, description: t.description, parameters: t.parameters as unknown as Record<string, unknown> },
  }));
}

function parseArgs(raw: string): Record<string, unknown> {
  try {
    const value = JSON.parse(raw) as unknown;
    return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** The same agent on OpenAI Chat Completions with function calling, for clients that standardise on OpenAI. */
export class OpenAiBrain implements Brain {
  readonly kind = "openai" as const;
  private readonly client: OpenAI;
  private readonly model: string;
  private readonly maxToolSteps: number;
  private readonly tools = openAiTools();

  constructor(options: OpenAiBrainOptions = {}) {
    this.client = options.client ?? new OpenAI(options.apiKey ? { apiKey: options.apiKey } : {});
    this.model = options.model ?? DEFAULT_OPENAI_MODEL;
    this.maxToolSteps = options.maxToolSteps ?? 6;
  }

  async greet(ctx: BrainContext): Promise<BrainReply> {
    return { text: ctx.settings.greeting, state: { history: [] } satisfies OpenAiState, understandMs: 0 };
  }

  async respond(ctx: BrainContext, raw: unknown, callerText: string): Promise<BrainReply> {
    const history = [...((raw as OpenAiState | undefined)?.history ?? [])];
    const note = interruptionNote(ctx);
    history.push({ role: "user", content: note ? `${note}\n${callerText}` : callerText });
    const system: Message = { role: "system", content: `${receptionistInstructions(ctx.settings)}\n\n${callContext(ctx)}` };

    const spoken: string[] = [];
    let llmMs = 0;
    let control: "end" | "transfer" | undefined;

    for (let step = 0; step < this.maxToolSteps && !control; step++) {
      const started = performance.now();
      const completion = await this.client.chat.completions.create({
        model: this.model,
        messages: [system, ...history],
        tools: this.tools,
      });
      llmMs += performance.now() - started;
      const message = completion.choices[0]?.message;
      if (!message) break;
      history.push({ role: "assistant", content: message.content ?? null, ...(message.tool_calls?.length ? { tool_calls: message.tool_calls } : {}) });
      if (message.content?.trim()) spoken.push(message.content.trim());

      const calls = (message.tool_calls ?? []).filter((c) => c.type === "function");
      if (calls.length === 0) break;
      for (const call of calls) {
        const output = await ctx.callTool(call.function.name, parseArgs(call.function.arguments));
        history.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify(output) });
        if (output.ok && CONTROL_TOOLS.has(call.function.name)) control = call.function.name === "end_call" ? "end" : "transfer";
      }
    }

    const text = spoken.join(" ").trim() || fallbackReply(control, ctx.settings);
    return { text, state: { history } satisfies OpenAiState, understandMs: Math.round(llmMs) };
  }

  async summarize(transcript: string): Promise<string | undefined> {
    const completion = await this.client.chat.completions.create({
      model: this.model,
      messages: [{ role: "user", content: `${SUMMARY_PROMPT}\n\n${transcript}` }],
    });
    return completion.choices[0]?.message.content?.trim() || undefined;
  }
}
