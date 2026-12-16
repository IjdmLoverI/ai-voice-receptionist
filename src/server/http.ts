import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import type { z } from "zod";
import { CallEndedError, CallNotFoundError } from "@/core/agent/agent";

export function json(data: unknown, status = 200): NextResponse {
  return NextResponse.json(data, { status, headers: { "Cache-Control": "no-store" } });
}

export function problem(status: number, error: string, message?: string): NextResponse {
  return json({ error, ...(message ? { message } : {}) }, status);
}

export async function parseBody<T extends z.ZodType>(request: Request, schema: T): Promise<{ data: z.infer<T> } | { response: NextResponse }> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    raw = {};
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    return { response: problem(400, "invalid_body", parsed.error.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; ")) };
  }
  return { data: parsed.data };
}

export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * The telephony gateway authenticates with a shared bearer token. Without a token
 * configured, only local development accepts gateway calls.
 */
export function isGatewayRequest(request: Request): boolean {
  const token = process.env.GATEWAY_TOKEN;
  const header = request.headers.get("authorization") ?? "";
  if (!token) return process.env.NODE_ENV !== "production" && header.startsWith("Bearer ");
  return safeEqual(header, `Bearer ${token}`);
}

export function agentErrorResponse(error: unknown): NextResponse {
  if (error instanceof CallNotFoundError) return problem(404, "call_not_found");
  if (error instanceof CallEndedError) return problem(409, "call_ended", "This call has already ended.");
  console.error("[receptionist:api]", error);
  return problem(500, "internal_error");
}
