import { describeIntegrations } from "@/core/runtime";
import { json } from "@/server/http";
import { getRuntime } from "@/server/runtime";

export const dynamic = "force-dynamic";

export async function GET() {
  const { agent } = await getRuntime();
  return json({ ok: true, brain: agent.brainKind, integrations: describeIntegrations(process.env) });
}
