import { buildRetellAgent, buildVapiAssistant } from "@/core/export/platforms";
import { problem } from "@/server/http";
import { getRuntime } from "@/server/runtime";

export const dynamic = "force-dynamic";

/** Downloads the assistant as Vapi or Retell JSON. The tool secret is a placeholder, never the real value. */
export async function GET(request: Request, { params }: { params: Promise<{ platform: string }> }) {
  const { platform } = await params;
  if (platform !== "vapi" && platform !== "retell") return problem(404, "unknown_platform");
  const { store } = await getRuntime();
  const settings = await store.read((db) => db.settings);
  const appUrl = process.env.PUBLIC_APP_URL ?? new URL(request.url).origin;
  const data = platform === "vapi" ? buildVapiAssistant(settings, { appUrl }) : buildRetellAgent(settings, { appUrl });
  return new Response(JSON.stringify(data, null, 2), {
    headers: {
      "Content-Type": "application/json",
      "Content-Disposition": `attachment; filename="${platform}-assistant.json"`,
      "Cache-Control": "no-store",
    },
  });
}
