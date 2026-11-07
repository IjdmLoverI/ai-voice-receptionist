import { safeEqual } from "./http";

/**
 * Platform tool webhooks (Vapi, Retell, the generic endpoint) share one secret,
 * sent as `x-vapi-secret` (Vapi's server secret), `x-tool-secret` or a bearer token.
 * Without TOOLS_SECRET only non-production builds accept calls.
 */
export function toolRequestAllowed(request: Request): boolean {
  const secret = process.env.TOOLS_SECRET;
  if (!secret) return process.env.NODE_ENV !== "production";
  const auth = request.headers.get("authorization");
  const candidates = [request.headers.get("x-vapi-secret"), request.headers.get("x-tool-secret"), auth?.startsWith("Bearer ") ? auth.slice(7) : null];
  return candidates.some((c) => c !== null && safeEqual(c, secret));
}
