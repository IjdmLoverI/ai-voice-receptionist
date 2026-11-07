import { json, problem } from "@/server/http";
import { getRuntime } from "@/server/runtime";

export const dynamic = "force-dynamic";

/** Transcript, tool events and analysis of one call. Brain state (LLM history) stays server-side. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { store } = await getRuntime();
  const call = await store.read((db) => db.calls.find((c) => c.id === id));
  if (!call) return problem(404, "call_not_found");
  const { state: _state, ...rest } = call;
  void _state;
  return json(rest);
}
