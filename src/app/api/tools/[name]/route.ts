import { json, problem } from "@/server/http";
import { getRuntime } from "@/server/runtime";
import { toolRequestAllowed } from "@/server/tool-auth";

export const dynamic = "force-dynamic";

/** Plain JSON tool endpoint for any other voice platform or workflow tool: POST the tool input, get its output. */
export async function POST(request: Request, { params }: { params: Promise<{ name: string }> }) {
  if (!toolRequestAllowed(request)) return problem(401, "unauthorized");
  const { name } = await params;
  const input = await request.json().catch(() => ({}));
  const { toolbox } = await getRuntime();
  const { output } = await toolbox.run(name, input);
  return json(output, output.ok || output.error !== "unknown_tool" ? 200 : 404);
}
