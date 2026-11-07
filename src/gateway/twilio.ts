import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Twilio request signature: HMAC-SHA1 over the full URL followed by every POST
 * parameter (sorted by name, name then value), keyed with the auth token, base64.
 */
export function computeSignature(authToken: string, url: string, params: Record<string, string>): string {
  const data = url + Object.keys(params)
    .sort()
    .map((key) => key + params[key])
    .join("");
  return createHmac("sha1", authToken).update(Buffer.from(data, "utf8")).digest("base64");
}

/** Twilio may sign with or without the default port, depending on how the webhook URL was entered. */
function urlVariants(url: string): string[] {
  const withoutPort = url.replace(/^(https:\/\/[^/:?]+):443(?=[/?]|$)/, "$1").replace(/^(http:\/\/[^/:?]+):80(?=[/?]|$)/, "$1");
  const withPort = withoutPort.replace(/^(https:\/\/[^/:?]+)(?=[/?]|$)/, "$1:443").replace(/^(http:\/\/[^/:?]+)(?=[/?]|$)/, "$1:80");
  return [...new Set([url, withoutPort, withPort])];
}

export function validateSignature(authToken: string, signature: string | null | undefined, url: string, params: Record<string, string>): boolean {
  if (!authToken || !signature) return false;
  const given = Buffer.from(signature);
  return urlVariants(url).some((candidate) => {
    const expected = Buffer.from(computeSignature(authToken, candidate, params));
    return expected.length === given.length && timingSafeEqual(expected, given);
  });
}

/**
 * A per-call token passed to the media stream as a custom parameter, so only
 * streams started by our own signed webhook are accepted on the WebSocket.
 */
export function streamToken(authToken: string, callSid: string): string {
  return createHmac("sha256", authToken).update(`stream:${callSid}`).digest("base64url");
}

export function verifyStreamToken(authToken: string, callSid: string, token: string | undefined): boolean {
  if (!token) return false;
  const expected = Buffer.from(streamToken(authToken, callSid));
  const given = Buffer.from(token);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

function escapeXml(value: string): string {
  return value.replace(/[<>&"']/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[c]!);
}

/** TwiML that connects the call to our Media Streams WebSocket. */
export function connectStreamTwiml(streamUrl: string, parameters: Record<string, string>): string {
  const params = Object.entries(parameters)
    .map(([name, value]) => `<Parameter name="${escapeXml(name)}" value="${escapeXml(value)}"/>`)
    .join("");
  return `<?xml version="1.0" encoding="UTF-8"?><Response><Connect><Stream url="${escapeXml(streamUrl)}">${params}</Stream></Connect></Response>`;
}

export function transferTwiml(number: string, announce = "Connecting you to the front desk now."): string {
  return `<?xml version="1.0" encoding="UTF-8"?><Response><Say>${escapeXml(announce)}</Say><Dial>${escapeXml(number)}</Dial></Response>`;
}

export function sayTwiml(text: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?><Response><Say>${escapeXml(text)}</Say><Hangup/></Response>`;
}

export interface CallControl {
  readonly name: string;
  transfer(callSid: string, number: string): Promise<void>;
  hangup(callSid: string): Promise<void>;
}

/** Demo call control: records what a real line would do. */
export class RecordingCallControl implements CallControl {
  readonly name = "recording";
  readonly actions: { action: "transfer" | "hangup"; callSid: string; number?: string }[] = [];

  async transfer(callSid: string, number: string): Promise<void> {
    this.actions.push({ action: "transfer", callSid, number });
  }

  async hangup(callSid: string): Promise<void> {
    this.actions.push({ action: "hangup", callSid });
  }
}

/** Live call control: redirects an in-progress call with new TwiML through Twilio's REST API. */
export class TwilioCallControl implements CallControl {
  readonly name = "twilio";
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly config: { accountSid: string; authToken: string; fetch?: typeof fetch; baseUrl?: string }) {
    this.fetchImpl = config.fetch ?? fetch;
  }

  private async update(callSid: string, body: Record<string, string>): Promise<void> {
    const { accountSid, authToken } = this.config;
    const url = `${this.config.baseUrl ?? "https://api.twilio.com"}/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/Calls/${encodeURIComponent(callSid)}.json`;
    const res = await this.fetchImpl(url, {
      method: "POST",
      headers: {
        Authorization: `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString("base64")}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams(body),
    });
    if (!res.ok) throw new Error(`Twilio call update failed with ${res.status}`);
  }

  transfer(callSid: string, number: string): Promise<void> {
    return this.update(callSid, { Twiml: transferTwiml(number) });
  }

  hangup(callSid: string): Promise<void> {
    return this.update(callSid, { Status: "completed" });
  }
}
