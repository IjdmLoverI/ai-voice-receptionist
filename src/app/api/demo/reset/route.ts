import { revalidatePath } from "next/cache";
import { json, limiter, problem, tooManyRequests } from "@/server/http";
import { resetDemoData } from "@/server/runtime";

export const dynamic = "force-dynamic";

/** Rebuilds the fictional demo data. Off unless DEMO_RESET=true, because it replaces everything in the store. */
export async function POST(request: Request) {
  const limited = tooManyRequests(request, limiter("start"));
  if (limited) return limited;
  if (process.env.DEMO_RESET !== "true") return problem(403, "disabled");
  await resetDemoData();
  revalidatePath("/", "layout");
  return json({ ok: true });
}
