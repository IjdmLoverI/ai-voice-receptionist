import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import type { z } from "zod";
import { CallEndedError, CallNotFoundError } from "@/core/agent/agent";
import { RateLimiter, clientKey } from "./rate-limit";

const limit = (name: string, fallback: number) => Number(process.env[name]) || fallback;
const limiters = globalThis as unknown as { __rl?: Record<"start" | "turn" | "liveWeb", RateLimiter> };
/**
 * Limits per address per minute (RATE_LIMIT_CALLS, RATE_LIMIT_TURNS), and for all
 * browser calls together per 24 hours when they use live providers (WEB_CALLS_PER_DAY).
 */
export function limiter(kind: "start" | "turn" | "liveWeb"): RateLimiter {
  limiters.__rl ??= {
    start: new RateLimiter(limit("RATE_LIMIT_CALLS", 20), 60_000),
    turn: new RateLimiter(limit("RATE_LIMIT_TURNS", 120), 60_000),
    liveWeb: new RateLimiter(limit("WEB_CALLS_PER_DAY", 50), 86_400_000),
  };
  return limiters.__rl[kind];
}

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

/** Public demo guard: a few calls and many turns per minute for each browser address. Gateway calls are not limited. */
export function tooManyRequests(request: Request, limiter: RateLimiter): NextResponse | null {
  if (isGatewayRequest(request) || limiter.allow(clientKey(request))) return null;
  return problem(429, "rate_limited", "Too many requests. Please wait a minute and try again.");
}

export function agentErrorResponse(error: unknown): NextResponse {
  if (error instanceof CallNotFoundError) return problem(404, "call_not_found");
  if (error instanceof CallEndedError) return problem(409, "call_ended", "This call has already ended.");
  console.error("[receptionist:api]", error);
  return problem(500, "internal_error");
}
