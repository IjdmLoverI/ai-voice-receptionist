import { z } from "zod";
import { normalizePhone } from "@/core/nlu/entities";
import { agentErrorResponse, isGatewayRequest, json, limiter, parseBody, problem, tooManyRequests } from "@/server/http";
import { getRuntime } from "@/server/runtime";

export const dynamic = "force-dynamic";

const Body = z.object({
  channel: z.enum(["web", "phone", "simulated"]).default("web"),
  from: z.string().max(32).optional(),
  providerCallId: z.string().max(64).optional(),
});

/** Starts a call. Browser calls are open (demo); phone and simulated calls come from the gateway. */
export async function POST(request: Request) {
  const limited = tooManyRequests(request, limiter("start"));
  if (limited) return limited;
  const parsed = await parseBody(request, Body);
  if ("response" in parsed) return parsed.response;
  const { channel, from, providerCallId } = parsed.data;
  if (channel !== "web" && !isGatewayRequest(request)) return problem(401, "unauthorized");
  if (channel === "web" && process.env.WEB_CALLS_LIVE === "true" && !limiter("liveWeb").allow("all")) {
    return problem(429, "daily_limit", "The daily limit for browser calls is reached. Please try again tomorrow.");
  }
  try {
    const { agentFor } = await getRuntime();
    const { call, greeting } = await agentFor(channel).startCall({
      channel,
      from: from ? (normalizePhone(from) ?? undefined) : undefined,
      providerCallId,
    });
    return json({ callId: call.id, brain: call.brain, greeting }, 201);
  } catch (error) {
    return agentErrorResponse(error);
  }
}
