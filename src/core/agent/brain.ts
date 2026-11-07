import type { DateTime } from "luxon";
import type { BrainKind, BusinessSettings, Channel } from "../domain/types";
import type { ToolOutput } from "../tools/handlers";

export interface BrainContext {
  settings: BusinessSettings;
  now: DateTime;
  channel: Channel;
  /** Caller ID on phone calls, E.164. */
  callerPhone?: string;
  /** Runs a tool and records it on the call's tool timeline. */
  callTool(name: string, input: Record<string, unknown>): Promise<ToolOutput>;
  /** Set when the caller cut off the previous agent reply. */
  interruption?: { heardText: string; fullText: string };
}

export interface BrainReply {
  text: string;
  state: unknown;
  /** Time spent outside tools on understanding (NLU or LLM), measured by the brain. */
  understandMs?: number;
}

/** A conversation policy: the deterministic demo NLU or an LLM with tool calling. */
export interface Brain {
  readonly kind: BrainKind;
  greet(ctx: BrainContext): Promise<BrainReply>;
  respond(ctx: BrainContext, state: unknown, callerText: string): Promise<BrainReply>;
  /** Optional model-written summary; the deterministic summary is used when absent or failing. */
  summarize?(transcript: string): Promise<string | undefined>;
}
