import { generateKeyPairSync, createVerify } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GoogleCalendar } from "@/core/adapters/calendar";
import { TwilioSms } from "@/core/adapters/sms";
import { classifyOutcome, scoreSentiment, summarizeCall } from "@/core/analysis/analysis";
import { demoBusinessSettings } from "@/core/demo/business";
import type { Appointment } from "@/core/domain/types";
import { JsonFileStore, emptyDb } from "@/core/store/store";

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

describe("TwilioSms", () => {
  it("posts a form-encoded message with basic auth", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ sid: "SM123" }, 201));
    const sms = new TwilioSms({ accountSid: "AC_test", authToken: "token", from: "+15035550100", fetch: fetchMock as unknown as typeof fetch });
    const result = await sms.send({ to: "+15035550142", body: "Hello" });
    expect(result).toEqual({ status: "sent", providerId: "SM123" });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://api.twilio.com/2010-04-01/Accounts/AC_test/Messages.json");
    expect(init.headers.Authorization).toBe(`Basic ${Buffer.from("AC_test:token").toString("base64")}`);
    expect(Object.fromEntries(init.body as URLSearchParams)).toEqual({ To: "+15035550142", From: "+15035550100", Body: "Hello" });
  });

  it("reports provider errors instead of throwing", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ message: "The 'To' number is not valid." }, 400));
    const sms = new TwilioSms({ accountSid: "AC", authToken: "t", from: "+1", fetch: fetchMock as unknown as typeof fetch });
    expect(await sms.send({ to: "bad", body: "x" })).toEqual({ status: "failed", error: "The 'To' number is not valid." });
  });
});

describe("GoogleCalendar", () => {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  const appt: Appointment = {
    id: "a1",
    code: "CF-1234",
    serviceId: "color",
    staffId: "priya",
    start: "2026-11-10T18:00:00Z",
    end: "2026-11-10T19:30:00Z",
    customerName: "Ava Chen",
    customerPhone: "+15035550177",
    status: "booked",
    createdAt: "",
    updatedAt: "",
    history: [],
  };

  it("signs a service-account JWT that verifies with the public key", () => {
    const cal = new GoogleCalendar({ calendarId: "c", clientEmail: "bot@example.iam", privateKey: pem.replace(/\n/g, "\\n"), now: () => 1_700_000_000_000 });
    const [header, claims, signature] = cal.signAssertion().split(".");
    const verifier = createVerify("RSA-SHA256");
    verifier.update(`${header}.${claims}`);
    expect(verifier.verify(publicKey, Buffer.from(signature!, "base64url"))).toBe(true);
    expect(JSON.parse(Buffer.from(claims!, "base64url").toString())).toMatchObject({
      iss: "bot@example.iam",
      scope: "https://www.googleapis.com/auth/calendar.events",
      exp: 1_700_003_600,
    });
  });

  it("exchanges the token once and creates, updates and deletes events", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ access_token: "ya29.test", expires_in: 3600 }))
      .mockResolvedValueOnce(jsonResponse({ id: "evt_1" }))
      .mockResolvedValueOnce(jsonResponse({ id: "evt_1" }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    const cal = new GoogleCalendar({ calendarId: "salon@group.calendar.google.com", clientEmail: "bot@x", privateKey: pem, fetch: fetchMock as unknown as typeof fetch });
    const input = { appointment: appt, serviceName: "Single-process color", staffName: "Priya", timeZone: "America/Los_Angeles" };
    expect(await cal.upsert(input)).toBe("evt_1");
    expect(await cal.upsert({ ...input, appointment: { ...appt, calendarEventId: "evt_1" } })).toBe("evt_1");
    await cal.remove({ ...appt, calendarEventId: "evt_1" });

    const calls = fetchMock.mock.calls.map(([url, init]) => [init.method, url]);
    expect(calls).toEqual([
      ["POST", "https://oauth2.googleapis.com/token"],
      ["POST", "https://www.googleapis.com/calendar/v3/calendars/salon%40group.calendar.google.com/events"],
      ["PATCH", "https://www.googleapis.com/calendar/v3/calendars/salon%40group.calendar.google.com/events/evt_1"],
      ["DELETE", "https://www.googleapis.com/calendar/v3/calendars/salon%40group.calendar.google.com/events/evt_1"],
    ]);
    const event = JSON.parse(fetchMock.mock.calls[1]![1].body);
    expect(event).toMatchObject({ summary: "Single-process color: Ava Chen", start: { dateTime: appt.start, timeZone: "America/Los_Angeles" } });
    expect(fetchMock.mock.calls[1]![1].headers.Authorization).toBe("Bearer ya29.test");
  });
});

describe("JsonFileStore", () => {
  let dir: string;
  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  it("creates the file on first read and serialises concurrent updates", async () => {
    dir = await mkdtemp(path.join(tmpdir(), "receptionist-"));
    const file = path.join(dir, "nested", "store.json");
    const store = new JsonFileStore(file, () => emptyDb(demoBusinessSettings(), "2026-11-07T00:00:00Z"));
    expect(await store.read((db) => db.calls.length)).toBe(0);
    await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        store.update((db) => {
          db.messages.push({ id: `m${i}`, callerName: "x", callerPhone: "+1", forWhom: "x", body: "x", urgent: false, status: "new", createdAt: "" });
        }),
      ),
    );
    const onDisk = JSON.parse(await readFile(file, "utf8"));
    expect(onDisk.messages).toHaveLength(20);
  });
});

describe("call analysis", () => {
  it("scores sentiment from the caller's words", () => {
    expect(scoreSentiment(["Thanks so much, that's perfect"]).label).toBe("positive");
    expect(scoreSentiment(["This is ridiculous and I'm frustrated"]).label).toBe("negative");
    expect(scoreSentiment(["I'd like a haircut on Tuesday"]).label).toBe("neutral");
  });

  it("classifies outcomes with transfer first and summarises from tool results", () => {
    const booked = { name: "book_appointment", ok: true, output: { appointment: { service: "Blowout", staff: "Maya", label: "Friday at 2 PM", customer_name: "Ava" } } };
    const events = [booked].map((e, i) => ({ ...e, id: String(i), turnId: "t", input: {}, at: "", durationMs: 1 }));
    expect(classifyOutcome({ events })).toBe("booked");
    expect(classifyOutcome({ events, control: { action: "transfer", reason: "upset" } })).toBe("transferred");
    expect(summarizeCall({ events, turns: [] })).toBe("Booked a blowout with Maya on Friday at 2 PM for Ava; SMS confirmation sent.");
  });
});
