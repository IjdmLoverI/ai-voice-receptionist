import { isGatewayRequest, safeEqual } from "./http";

type Env = Record<string, string | undefined>;

/** Any of these means real calls, texts or bookings, so the settings need an owner. */
const LIVE_KEYS = [
  "ANTHROPIC_API_KEY",
  "OPENAI_API_KEY",
  "TWILIO_AUTH_TOKEN",
  "DEEPGRAM_API_KEY",
  "ELEVENLABS_API_KEY",
  "GOOGLE_SERVICE_ACCOUNT_KEY",
  "GATEWAY_TOKEN",
  "TOOLS_SECRET",
];

export function needsAdminPassword(env: Env): boolean {
  return !env.ADMIN_PASSWORD && LIVE_KEYS.some((key) => env[key]);
}

/** Why the settings can't be saved on this deployment, or nothing when they can. */
export function settingsLock(env: Env): string | undefined {
  if (env.SETTINGS_READ_ONLY === "true") return "Settings are read-only on this deployment.";
  if (needsAdminPassword(env)) return "Settings are locked: live keys are set, but ADMIN_PASSWORD is not.";
  return undefined;
}

/** Endpoints that check their own secret (tool webhooks, the gateway) or hold no caller data (health). */
function hasOwnAuth(request: Request, pathname: string): boolean {
  if (pathname === "/api/health" || pathname.startsWith("/api/tools/") || pathname.startsWith("/api/integrations/")) return true;
  const callApi = pathname === "/api/calls" || pathname.startsWith("/api/calls/");
  return callApi && request.method === "POST" && isGatewayRequest(request);
}

/** With ADMIN_PASSWORD set, everything else needs basic auth. Any user name works. */
export function adminAllowed(request: Request, pathname: string, env: Env): boolean {
  if (!env.ADMIN_PASSWORD || hasOwnAuth(request, pathname)) return true;
  const header = request.headers.get("authorization") ?? "";
  if (!/^basic /i.test(header)) return false;
  const credentials = Buffer.from(header.slice(6), "base64").toString("utf8");
  return safeEqual(credentials.slice(credentials.indexOf(":") + 1), env.ADMIN_PASSWORD);
}
