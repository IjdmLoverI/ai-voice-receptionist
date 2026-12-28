import Anthropic from "@anthropic-ai/sdk";
import type { Brain, BrainContext, BrainReply } from "../agent/brain";
import { TOOL_SPECS } from "../tools/specs";
import { SUMMARY_PROMPT, callContext, fallbackReply, interruptionNote, receptionistInstructions } from "./prompt";

export type Effort = "low" | "medium" | "high" | "xhigh" | "max";

export interface AnthropicBrainOptions {
  client?: Anthropic;
  apiKey?: string;
  model?: string;
  /** Voice turns are short; "low" keeps latency down. */
  effort?: Effort;
  maxToolSteps?: number;
}

interface AnthropicState {
  history: Anthropic.Beta.BetaMessageParam[];
}

const FALLBACK_BETA = "server-side-fallback-2026-07-01";
const CONTROL_TOOLS = new Set(["end_call", "transfer_call"]);

export const DEFAULT_ANTHROPIC_MODEL = "claude-opus-5-5";

function anthropicTools(): Anthropic.Beta.BetaTool[] {
  return TOOL_SPECS.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters }));
}

/**
 * Claude with tool calling, on a manual loop so every tool call goes through the
 * call's tool timeline. History is append-only: the assistant content (thinking
 * blocks included) is stored exactly as returned and never edited. Only a turn
 * the model refused is left out.
 */
export class AnthropicBrain implements Brain {
  readonly kind = "anthropic" as const;
  private readonly client: Anthropic;
  private readonly model: string;
  private readonly effort: Effort;
  private readonly maxToolSteps: number;
  private readonly tools = anthropicTools();

  constructor(options: AnthropicBrainOptions = {}) {
    this.client = options.client ?? new Anthropic(options.apiKey ? { apiKey: options.apiKey } : {});
    this.model = options.model ?? DEFAULT_ANTHROPIC_MODEL;
    this.effort = options.effort ?? "low";
    this.maxToolSteps = options.maxToolSteps ?? 6;
  }

  async greet(ctx: BrainContext): Promise<BrainReply> {
    return { text: ctx.settings.greeting, state: { history: [] } satisfies AnthropicState, understandMs: 0 };
  }

  private system(ctx: BrainContext): Anthropic.Beta.BetaTextBlockParam[] {
    return [
      { type: "text", text: receptionistInstructions(ctx.settings), cache_control: { type: "ephemeral" } },
      { type: "text", text: callContext(ctx) },
    ];
  }

  private create(system: Anthropic.Beta.BetaTextBlockParam[], messages: Anthropic.Beta.BetaMessageParam[]) {
    return this.client.beta.messages.create({
      model: this.model,
      max_tokens: 4096,
      system,
      tools: this.tools,
      messages,
      output_config: { effort: this.effort },
      betas: [FALLBACK_BETA],
      fallbacks: "default",
    });
  }

  async respond(ctx: BrainContext, raw: unknown, callerText: string): Promise<BrainReply> {
    const earlier = (raw as AnthropicState | undefined)?.history ?? [];
    const history = [...earlier];
    const note = interruptionNote(ctx);
    history.push({ role: "user", content: note ? `${note}\n${callerText}` : callerText });

    const system = this.system(ctx);
    const spoken: string[] = [];
    let llmMs = 0;
    let control: "end" | "transfer" | undefined;

    for (let step = 0; step < this.maxToolSteps && !control; step++) {
      const started = performance.now();
      const response = await this.create(system, history);
      llmMs += performance.now() - started;

      if (response.stop_reason === "refusal") {
        // A declined turn left in the history gets the next turns declined too.
        const text = "Sorry, I can't help with that one. I can take a message or connect you with the front desk.";
        return { text, state: { history: earlier } satisfies AnthropicState, understandMs: Math.round(llmMs) };
      }
      history.push({ role: "assistant", content: response.content });
      for (const block of response.content) if (block.type === "text" && block.text.trim()) spoken.push(block.text.trim());

      const toolUses = response.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
      if (response.stop_reason !== "tool_use" || toolUses.length === 0) break;

      // All results of one assistant turn go back in a single user message.
      const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
      for (const use of toolUses) {
        const output = await ctx.callTool(use.name, (use.input ?? {}) as Record<string, unknown>);
        results.push({ type: "tool_result", tool_use_id: use.id, content: JSON.stringify(output), is_error: !output.ok });
        if (output.ok && CONTROL_TOOLS.has(use.name)) control = use.name === "end_call" ? "end" : "transfer";
      }
      history.push({ role: "user", content: results });
    }

    const text = spoken.join(" ").trim() || fallbackReply(control, ctx.settings);
    return { text, state: { history } satisfies AnthropicState, understandMs: Math.round(llmMs) };
  }

  async summarize(transcript: string): Promise<string | undefined> {
    const response = await this.client.beta.messages.create({
      model: this.model,
      max_tokens: 2048,
      output_config: { effort: "low" },
      betas: [FALLBACK_BETA],
      fallbacks: "default",
      messages: [{ role: "user", content: `${SUMMARY_PROMPT}\n\n${transcript}` }],
    });
    if (response.stop_reason === "refusal") return undefined;
    const text = response.content
      .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
      .map((b) => b.text)
      .join(" ")
      .trim();
    return text || undefined;
  }
}
