import { z } from "zod";
import { agentErrorResponse, isGatewayRequest, json, parseBody, problem } from "@/server/http";
import { getRuntime } from "@/server/runtime";

export const dynamic = "force-dynamic";

const ms = z.number().min(0).max(120_000).optional();
const Body = z.object({ metrics: z.object({ turnId: z.string().max(64), sttMs: ms, roundTripMs: ms, ttsStartMs: ms }).optional() });

/** The caller hung up. Also accepts `navigator.sendBeacon` bodies (sent as text/plain). */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const parsed = await parseBody(request, Body);
  if ("response" in parsed) return parsed.response;
  try {
    const { agentFor, store } = await getRuntime();
    const channel = await store.read((db) => db.calls.find((c) => c.id === id)?.channel);
    if (!channel) return problem(404, "call_not_found");
    if (channel !== "web" && !isGatewayRequest(request)) return problem(401, "unauthorized");
    const call = await agentFor(channel).endCall(id, parsed.data.metrics);
    return json({ status: call.status, outcome: call.outcome, summary: call.summary, durationSec: call.durationSec });
  } catch (error) {
    return agentErrorResponse(error);
  }
}
