import { revalidatePath } from "next/cache";
import { parseSettings } from "@/core/domain/settings-schema";
import { json, problem } from "@/server/http";
import { getRuntime } from "@/server/runtime";

export const dynamic = "force-dynamic";

export async function GET() {
  const { store } = await getRuntime();
  return json(await store.read((db) => db.settings));
}

export async function PUT(request: Request) {
  const body = await request.json().catch(() => null);
  const result = parseSettings(body);
  if (!result.ok) return json({ error: "invalid_settings", errors: result.errors }, 400);
  if (process.env.SETTINGS_READ_ONLY === "true") return problem(403, "read_only", "Settings are read-only on this deployment.");
  const { store } = await getRuntime();
  await store.update((db) => {
    db.settings = result.settings;
  });
  revalidatePath("/", "layout");
  return json(result.settings);
}
