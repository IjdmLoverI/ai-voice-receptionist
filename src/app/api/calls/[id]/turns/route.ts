import { z } from "zod";
import { agentErrorResponse, isGatewayRequest, json, limiter, parseBody, problem, tooManyRequests } from "@/server/http";
import { getRuntime } from "@/server/runtime";

export const dynamic = "force-dynamic";

const ms = z.number().min(0).max(120_000).optional();

const Body = z.object({
  text: z.string().trim().min(1).max(1000),
  interruption: z.object({ turnId: z.string().max(64), heardChars: z.number().int().min(0).max(5000) }).optional(),
  metrics: z.object({ turnId: z.string().max(64), sttMs: ms, roundTripMs: ms, ttsStartMs: ms }).optional(),
});

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const limited = tooManyRequests(request, limiter("turn"));
  if (limited) return limited;
  const { id } = await params;
  const parsed = await parseBody(request, Body);
  if ("response" in parsed) return parsed.response;
  try {
    const { agentFor, store } = await getRuntime();
    const channel = await store.read((db) => db.calls.find((c) => c.id === id)?.channel);
    if (!channel) return problem(404, "call_not_found");
    if (channel !== "web" && !isGatewayRequest(request)) return problem(401, "unauthorized");
    const result = await agentFor(channel).handleTurn(id, parsed.data);
    return json({
      callerTurn: result.callerTurn,
      agentTurn: result.agentTurn,
      events: result.events,
      control: result.control,
      ended: result.ended,
      status: result.call.status,
      outcome: result.call.outcome,
    });
  } catch (error) {
    return agentErrorResponse(error);
  }
}
