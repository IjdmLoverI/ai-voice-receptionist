import { revalidatePath } from "next/cache";
import { json, limiter, problem, tooManyRequests } from "@/server/http";
import { resetDemoData } from "@/server/runtime";

export const dynamic = "force-dynamic";

/** Rebuilds the fictional demo data. Turn off with DEMO_RESET=false on a deployment with real data. */
export async function POST(request: Request) {
  const limited = tooManyRequests(request, limiter("start"));
  if (limited) return limited;
  if (process.env.DEMO_RESET === "false") return problem(403, "disabled");
  await resetDemoData();
  revalidatePath("/", "layout");
  return json({ ok: true });
}
