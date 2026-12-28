import { describe, expect, it, vi } from "vitest";
import type { CalendarSync } from "@/core/adapters/calendar";
import { OutboxSms } from "@/core/adapters/sms";
import { MemoryStore, emptyDb } from "@/core/store/store";
import { createToolbox } from "@/core/tools/handlers";
import { TOOL_INPUTS, TOOL_NAMES, TOOL_SPECS } from "@/core/tools/specs";
import { appointment, at, settings, testToolbox } from "./helpers";

const SAT = "2026-11-07T10:00";

const booking = {
  service: "Short haircut",
  start: "2026-11-10T15:00:00-08:00",
  customer_name: "Sam Rivera",
  customer_phone: "(503) 555-0142",
};

describe("tool specs", () => {
  it("defines a JSON schema and a validator for every tool", () => {
    expect(TOOL_SPECS.map((t) => t.name)).toEqual([...TOOL_NAMES]);
    for (const spec of TOOL_SPECS) {
      expect(spec.parameters.additionalProperties).toBe(false);
      for (const key of spec.parameters.required) expect(spec.parameters.properties).toHaveProperty(key);
      expect(TOOL_INPUTS[spec.name]).toBeDefined();
    }
  });
});

describe("tool handlers", () => {
  it("rejects unknown tools and invalid input", async () => {
    const { toolbox } = testToolbox(SAT);
    expect((await toolbox.run("launch_rocket", {})).output).toMatchObject({ ok: false, error: "unknown_tool" });
    expect((await toolbox.run("book_appointment", { service: "beard" })).output).toMatchObject({ ok: false, error: "invalid_input" });
  });

  it("answers business questions with dynamic hours", async () => {
    const { toolbox } = testToolbox(SAT);
    const { output } = await toolbox.run("get_business_info", { topic: "hours on Thursday" });
    expect(output).toMatchObject({ ok: true, answers: [{ answer: "On Thursday, November 12 we're open 9 AM to 8 PM." }] });
  });

  it("checks an exact time and returns ISO starts with the business offset", async () => {
    const { toolbox } = testToolbox(SAT);
    const { output } = await toolbox.run("check_availability", { service: "short-cut", date: "2026-11-10", time: "15:00" });
    expect(output).toMatchObject({
      ok: true,
      requested: { available: true, label: "Tuesday, November 10 at 3 PM" },
      slots: [{ start: "2026-11-10T15:00:00-08:00", staff: "Maya" }],
    });
  });

  it("understands natural language in `when`", async () => {
    const { toolbox } = testToolbox(SAT);
    const { output } = await toolbox.run("check_availability", { service: "highlights", when: "next Friday after 2pm", staff: "Priya" });
    const slots = output.slots as { start: string; staff: string }[];
    expect(slots.length).toBeGreaterThan(0);
    for (const s of slots) {
      expect(s.staff).toBe("Priya");
      expect(s.start.startsWith("2026-11-13T1")).toBe(true);
      expect(Number(s.start.slice(11, 13))).toBeGreaterThanOrEqual(14);
    }
  });

  it("reports unknown services with the menu", async () => {
    const { toolbox } = testToolbox(SAT);
    const { output } = await toolbox.run("check_availability", { service: "manicure", date: "2026-11-10" });
    expect(output).toMatchObject({ ok: false, error: "unknown_service" });
    expect(output.services).toContain("Beard trim");
  });

  it("books, stores the appointment and queues an SMS in the outbox", async () => {
    const { toolbox, store } = testToolbox(SAT);
    const { output, appointmentId } = await toolbox.run("book_appointment", booking, { callId: "call-1" });
    expect(output).toMatchObject({ ok: true, appointment: { service: "Short haircut", phone_last4: "0142" }, sms: { status: "demo" } });
    const db = await store.read((d) => d);
    expect(db.appointments).toHaveLength(1);
    expect(db.appointments[0]).toMatchObject({ id: appointmentId, customerPhone: "+15035550142", callId: "call-1", start: "2026-11-10T23:00:00Z" });
    expect(db.appointments[0]!.code).toMatch(/^CF-\d{6}$/);
    expect(db.outbox).toHaveLength(1);
    expect(db.outbox[0]).toMatchObject({ kind: "confirmation", provider: "outbox", status: "demo", callId: "call-1" });
  });

  it("never double-books under concurrent requests", async () => {
    const { toolbox, store } = testToolbox(SAT);
    const one = { ...booking, staff: "Jordan" };
    const two = { ...booking, staff: "Jordan", customer_name: "Ava Chen", customer_phone: "503 555 0177" };
    const results = await Promise.all([toolbox.run("book_appointment", one), toolbox.run("book_appointment", two)]);
    const ok = results.filter((r) => r.output.ok);
    const taken = results.filter((r) => r.output.error === "slot_taken");
    expect(ok).toHaveLength(1);
    expect(taken).toHaveLength(1);
    expect((taken[0]!.output.alternatives as unknown[]).length).toBeGreaterThan(0);
    expect(await store.read((d) => d.appointments.length)).toBe(1);
  });

  it("stops the same caller booking two overlapping appointments", async () => {
    const { toolbox } = testToolbox(SAT);
    await toolbox.run("book_appointment", booking);
    const { output } = await toolbox.run("book_appointment", { ...booking, service: "beard" });
    expect(output).toMatchObject({ ok: false, error: "customer_already_booked" });
  });

  it("asks again instead of booking someone else when the stylist's name is unknown", async () => {
    const existing = appointment({ serviceId: "beard", staffId: "jordan", start: "2026-11-10T18:00:00Z", end: "2026-11-10T18:20:00Z" });
    const { toolbox, store } = testToolbox(SAT, settings(), [existing]);
    const calls = [
      await toolbox.run("check_availability", { service: "beard", date: "2026-11-10", staff: "Prya" }),
      await toolbox.run("book_appointment", { ...booking, staff: "Prya" }),
      await toolbox.run("reschedule_appointment", { appointment_id: existing.id, new_start: "2026-11-10T11:00:00-08:00", staff: "Prya" }),
    ];
    for (const { output } of calls) expect(output).toMatchObject({ ok: false, error: "unknown_staff", team: expect.arrayContaining(["Priya"]) });
    expect(await store.read((d) => d.appointments)).toEqual([existing]);
    expect((await toolbox.run("book_appointment", { ...booking, staff: "anyone" })).output.ok).toBe(true);
  });

  it("rejects incomplete phone numbers and times outside hours", async () => {
    const { toolbox } = testToolbox(SAT);
    expect((await toolbox.run("book_appointment", { ...booking, customer_phone: "555 0142" })).output.error).toBe("invalid_phone");
    expect((await toolbox.run("book_appointment", { ...booking, start: "2026-11-10T20:00:00-08:00" })).output.error).toBe("outside_hours");
  });

  it("finds appointments by phone or code and reschedules with the same stylist when free", async () => {
    const existing = appointment({ serviceId: "color", staffId: "priya", start: "2026-11-10T18:00:00Z", end: "2026-11-10T19:30:00Z", customerPhone: "+15035550142" });
    const { toolbox, store } = testToolbox(SAT, settings(), [existing]);
    const byPhone = await toolbox.run("find_appointments", { phone: "503-555-0142" });
    const byCode = await toolbox.run("find_appointments", { code: existing.code.toLowerCase() });
    expect(byPhone.output.appointments).toEqual(byCode.output.appointments);
    const { output } = await toolbox.run("reschedule_appointment", { appointment_id: existing.id, new_start: "2026-11-10T10:30:00-08:00" });
    expect(output).toMatchObject({ ok: true, appointment: { staff: "Priya", label: "Tuesday, November 10 at 10:30 AM" }, previous_time: "Tuesday, November 10 at 10 AM" });
    const db = await store.read((d) => d);
    expect(db.appointments[0]!.history.at(-1)).toMatchObject({ action: "rescheduled" });
    expect(db.outbox[0]!.kind).toBe("reschedule");
  });

  it("uses the caller ID when no phone is given to find_appointments", async () => {
    const existing = appointment({ serviceId: "beard", staffId: "jordan", start: "2026-11-10T18:00:00Z", end: "2026-11-10T18:20:00Z", customerPhone: "+15035550142" });
    const { toolbox } = testToolbox(SAT, settings(), [existing]);
    const { output } = await toolbox.run("find_appointments", {}, { callerPhone: "+15035550142" });
    expect((output.appointments as unknown[]).length).toBe(1);
  });

  it("flags late cancellations and includes the policy", async () => {
    const soon = appointment({ serviceId: "beard", staffId: "jordan", start: "2026-11-07T20:00:00Z", end: "2026-11-07T20:20:00Z" });
    const { toolbox, store } = testToolbox(SAT, settings(), [soon]);
    const { output } = await toolbox.run("cancel_appointment", { appointment_id: soon.id });
    expect(output).toMatchObject({ ok: true, late_cancellation: true, policy: expect.stringMatching(/24 hours/) });
    expect(await store.read((d) => d.appointments[0]!.status)).toBe("cancelled");
    expect((await toolbox.run("cancel_appointment", { appointment_id: soon.id })).output.error).toBe("not_found");
  });

  it("takes a message and sends a receipt", async () => {
    const { toolbox, store } = testToolbox(SAT);
    const { output } = await toolbox.run("take_message", {
      caller_name: "Dana Whitfield",
      caller_phone: "503 555 0123",
      message: "Call me about a color correction, it's urgent",
      for_whom: "priya",
      urgent: true,
    });
    expect(output).toMatchObject({ ok: true, for_whom: "Priya" });
    const db = await store.read((d) => d);
    expect(db.messages[0]).toMatchObject({ callerPhone: "+15035550123", urgent: true, status: "new" });
    expect(db.outbox[0]).toMatchObject({ kind: "message-receipt", to: "+15035550123" });
  });

  it("transfers only while the front desk is open", async () => {
    const open = testToolbox(SAT);
    const t = await open.toolbox.run("transfer_call", { reason: "asked for a person" });
    expect(t.control).toEqual({ action: "transfer", reason: "asked for a person", transferTo: "+15035550101" });
    const closed = testToolbox("2026-11-08T12:00"); // Sunday
    expect((await closed.toolbox.run("transfer_call", { reason: "x" })).output.error).toBe("front_desk_closed");
  });

  it("ends the call through a control signal", async () => {
    const { toolbox } = testToolbox(SAT);
    expect((await toolbox.run("end_call", {})).control).toMatchObject({ action: "end" });
  });

  it("keeps the booking when the calendar sync fails", async () => {
    const calendar: CalendarSync = { provider: "google", upsert: vi.fn().mockRejectedValue(new Error("503")), remove: vi.fn() };
    const onError = vi.fn();
    const store = new MemoryStore(emptyDb(settings(), "2026-11-01T00:00:00Z"));
    const toolbox = createToolbox({ store, sms: new OutboxSms(), calendar, now: () => at(SAT), onError });
    const { output } = await toolbox.run("book_appointment", booking);
    expect(output.ok).toBe(true);
    expect(onError).toHaveBeenCalledWith("calendar", expect.any(Error));
  });

  it("stores the calendar event id from the sync", async () => {
    const calendar: CalendarSync = { provider: "google", upsert: vi.fn().mockResolvedValue("evt_123"), remove: vi.fn() };
    const store = new MemoryStore(emptyDb(settings(), "2026-11-01T00:00:00Z"));
    const toolbox = createToolbox({ store, sms: new OutboxSms(), calendar, now: () => at(SAT) });
    await toolbox.run("book_appointment", booking);
    expect(await store.read((d) => d.appointments[0]!.calendarEventId)).toBe("evt_123");
  });
});
