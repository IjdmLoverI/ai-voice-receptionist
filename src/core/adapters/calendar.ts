import { createSign } from "node:crypto";
import type { Appointment } from "../domain/types";

export interface CalendarEventInput {
  appointment: Appointment;
  serviceName: string;
  staffName: string;
  timeZone: string;
}

export interface CalendarSync {
  readonly provider: "local" | "google";
  /** Creates or updates the event and returns its id. */
  upsert(input: CalendarEventInput): Promise<string>;
  remove(appointment: Appointment): Promise<void>;
}

/** Demo mode: the app's own bookings view is the calendar. */
export class LocalCalendar implements CalendarSync {
  readonly provider = "local" as const;

  async upsert(input: CalendarEventInput): Promise<string> {
    return input.appointment.calendarEventId ?? `local-${input.appointment.id}`;
  }

  async remove(): Promise<void> {}
}

export interface GoogleCalendarConfig {
  calendarId: string;
  clientEmail: string;
  /** PEM private key of the service account; "\n" escapes are accepted. */
  privateKey: string;
  fetch?: typeof fetch;
  now?: () => number;
}

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const API = "https://www.googleapis.com/calendar/v3";

function base64url(input: Buffer | string): string {
  return Buffer.from(input).toString("base64").replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
}

/** Service-account access to one Google Calendar (share the calendar with the account's email). */
export class GoogleCalendar implements CalendarSync {
  readonly provider = "google" as const;
  private token?: { value: string; expiresAt: number };
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;

  constructor(private readonly config: GoogleCalendarConfig) {
    this.fetchImpl = config.fetch ?? fetch;
    this.now = config.now ?? Date.now;
  }

  signAssertion(): string {
    const iat = Math.floor(this.now() / 1000);
    const header = base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
    const claims = base64url(
      JSON.stringify({
        iss: this.config.clientEmail,
        scope: "https://www.googleapis.com/auth/calendar.events",
        aud: TOKEN_URL,
        iat,
        exp: iat + 3600,
      }),
    );
    const signer = createSign("RSA-SHA256");
    signer.update(`${header}.${claims}`);
    const key = this.config.privateKey.replace(/\\n/g, "\n");
    return `${header}.${claims}.${base64url(signer.sign(key))}`;
  }

  private async accessToken(): Promise<string> {
    if (this.token && this.token.expiresAt > this.now() + 60_000) return this.token.value;
    const res = await this.fetchImpl(TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: this.signAssertion() }),
    });
    if (!res.ok) throw new Error(`Google token request failed with ${res.status}`);
    const data = (await res.json()) as { access_token: string; expires_in: number };
    this.token = { value: data.access_token, expiresAt: this.now() + data.expires_in * 1000 };
    return data.access_token;
  }

  private async call(method: string, pathname: string, body?: unknown): Promise<unknown> {
    const res = await this.fetchImpl(`${API}${pathname}`, {
      method,
      headers: { Authorization: `Bearer ${await this.accessToken()}`, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!res.ok && !(method === "DELETE" && (res.status === 404 || res.status === 410))) {
      throw new Error(`Google Calendar ${method} failed with ${res.status}`);
    }
    return res.status === 204 || method === "DELETE" ? undefined : res.json();
  }

  async upsert(input: CalendarEventInput): Promise<string> {
    const { appointment: a } = input;
    const event = {
      summary: `${input.serviceName}: ${a.customerName}`,
      description: `With ${input.staffName}. Phone ${a.customerPhone}. Code ${a.code}. Booked by the AI receptionist.`,
      start: { dateTime: a.start, timeZone: input.timeZone },
      end: { dateTime: a.end, timeZone: input.timeZone },
      extendedProperties: { private: { appointmentId: a.id } },
    };
    const calendar = encodeURIComponent(this.config.calendarId);
    if (a.calendarEventId && !a.calendarEventId.startsWith("local-")) {
      await this.call("PATCH", `/calendars/${calendar}/events/${encodeURIComponent(a.calendarEventId)}`, event);
      return a.calendarEventId;
    }
    const created = (await this.call("POST", `/calendars/${calendar}/events`, event)) as { id: string };
    return created.id;
  }

  async remove(appointment: Appointment): Promise<void> {
    if (!appointment.calendarEventId || appointment.calendarEventId.startsWith("local-")) return;
    const calendar = encodeURIComponent(this.config.calendarId);
    await this.call("DELETE", `/calendars/${calendar}/events/${encodeURIComponent(appointment.calendarEventId)}`);
  }
}
