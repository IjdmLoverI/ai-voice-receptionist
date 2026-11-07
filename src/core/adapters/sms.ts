export interface SmsResult {
  status: "demo" | "sent" | "failed";
  providerId?: string;
  error?: string;
}

export interface SmsSender {
  readonly provider: "outbox" | "twilio";
  send(message: { to: string; body: string }): Promise<SmsResult>;
}

/** Demo mode: nothing leaves the machine; the message is only stored in the outbox. */
export class OutboxSms implements SmsSender {
  readonly provider = "outbox" as const;

  async send(): Promise<SmsResult> {
    return { status: "demo" };
  }
}

export interface TwilioSmsConfig {
  accountSid: string;
  authToken: string;
  from: string;
  fetch?: typeof fetch;
  baseUrl?: string;
}

export class TwilioSms implements SmsSender {
  readonly provider = "twilio" as const;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly config: TwilioSmsConfig) {
    this.fetchImpl = config.fetch ?? fetch;
  }

  async send(message: { to: string; body: string }): Promise<SmsResult> {
    const { accountSid, authToken, from } = this.config;
    const base = this.config.baseUrl ?? "https://api.twilio.com";
    const url = `${base}/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/Messages.json`;
    try {
      const res = await this.fetchImpl(url, {
        method: "POST",
        headers: {
          Authorization: `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString("base64")}`,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({ To: message.to, From: from, Body: message.body }),
      });
      const data = (await res.json().catch(() => ({}))) as { sid?: string; message?: string };
      if (!res.ok) return { status: "failed", error: data.message ?? `Twilio returned ${res.status}` };
      return { status: "sent", providerId: data.sid };
    } catch (error) {
      return { status: "failed", error: error instanceof Error ? error.message : String(error) };
    }
  }
}
