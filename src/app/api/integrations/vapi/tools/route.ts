import { normalizePhone } from "@/core/nlu/entities";
import { json, problem } from "@/server/http";
import { getRuntime } from "@/server/runtime";
import { toolRequestAllowed } from "@/server/tool-auth";

export const dynamic = "force-dynamic";

interface VapiToolCall {
  id: string;
  name?: string;
  function?: { name: string; arguments?: unknown };
  arguments?: unknown;
}

interface VapiBody {
  message?: {
    type?: string;
    toolCallList?: VapiToolCall[];
    toolWithToolCallList?: { toolCall?: VapiToolCall }[];
    call?: { id?: string; customer?: { number?: string } };
  };
}

function args(raw: unknown): Record<string, unknown> {
  if (typeof raw === "string") {
    try {
      return JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return {};
    }
  }
  return raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
}

/** Vapi "tool-calls" server message: run each call through the same toolbox and answer with results. */
export async function POST(request: Request) {
  if (!toolRequestAllowed(request)) return problem(401, "unauthorized");
  const body = (await request.json().catch(() => ({}))) as VapiBody;
  const message = body.message;
  if (message?.type !== "tool-calls") return json({ ok: true });
  const calls = message.toolCallList ?? message.toolWithToolCallList?.map((t) => t.toolCall).filter((c): c is VapiToolCall => Boolean(c)) ?? [];
  const callerPhone = normalizePhone(message.call?.customer?.number ?? "");
  const { toolbox } = await getRuntime();
  const results = await Promise.all(
    calls.map(async (call) => {
      const name = call.function?.name ?? call.name ?? "";
      const { output } = await toolbox.run(name, args(call.function?.arguments ?? call.arguments), { callerPhone });
      return { toolCallId: call.id, result: JSON.stringify(output) };
    }),
  );
  return json({ results });
}
