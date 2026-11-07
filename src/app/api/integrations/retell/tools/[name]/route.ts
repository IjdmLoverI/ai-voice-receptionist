import { normalizePhone } from "@/core/nlu/entities";
import { json, problem } from "@/server/http";
import { getRuntime } from "@/server/runtime";
import { toolRequestAllowed } from "@/server/tool-auth";

export const dynamic = "force-dynamic";

interface RetellBody {
  name?: string;
  args?: Record<string, unknown>;
  call?: { call_id?: string; from_number?: string };
}

/** Retell custom function: `{ name, args, call }` in, any JSON out (Retell hands it to the LLM). */
export async function POST(request: Request, { params }: { params: Promise<{ name: string }> }) {
  if (!toolRequestAllowed(request)) return problem(401, "unauthorized");
  const { name } = await params;
  const body = (await request.json().catch(() => ({}))) as RetellBody;
  const { toolbox } = await getRuntime();
  const { output } = await toolbox.run(name, body.args ?? {}, { callerPhone: normalizePhone(body.call?.from_number ?? "") });
  return json(output);
}
