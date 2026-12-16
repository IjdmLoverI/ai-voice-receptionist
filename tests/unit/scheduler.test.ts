import { describe, expect, it } from "vitest";
import { evaluateSlot, findSlots, openingWindows, spreadSlots, suggestAlternatives } from "@/core/scheduling/engine";
import { localDate } from "@/core/scheduling/time";
import { appointment, at, settings, ZONE } from "./helpers";

const allHours = (open: string, close: string) => ({
  mon: [{ open, close }],
  tue: [{ open, close }],
  wed: [{ open, close }],
  thu: [{ open, close }],
  fri: [{ open, close }],
  sat: [{ open, close }],
  sun: [{ open, close }],
});

describe("opening windows", () => {
  it("returns the business-local window as absolute instants", () => {
    const [w] = openingWindows(settings(), "2026-11-10");
    expect(w?.start.toUTC().toISO()).toBe("2026-11-10T17:00:00.000Z");
    expect(w?.end.toUTC().toISO()).toBe("2026-11-11T03:00:00.000Z");
  });

  it("is empty on closed weekdays and closure dates", () => {
    expect(openingWindows(settings(), "2026-11-09")).toEqual([]); // Monday
    expect(openingWindows(settings(), "2026-11-26")).toEqual([]); // Thanksgiving closure
  });

  it("keeps 9 AM local across the spring-forward change", () => {
    const before = openingWindows(settings(), "2026-03-06")[0]!; // Friday, PST
    const after = openingWindows(settings(), "2026-03-10")[0]!; // Tuesday, PDT
    expect(before.start.toUTC().hour).toBe(17);
    expect(after.start.toUTC().hour).toBe(16);
    expect(after.start.setZone(ZONE).hour).toBe(9);
  });
});

describe("DST edge cases (overnight test business)", () => {
  const night = settings({ hours: allHours("01:00", "04:00"), closures: [] });
  const ctx = (nowIso: string) => ({ settings: night, appointments: [], now: at(nowIso) });

  it("skips the non-existent hour on spring-forward day", () => {
    const slots = findSlots(ctx("2026-03-01T00:00"), { serviceId: "short-cut", fromDate: "2026-03-08", toDate: "2026-03-08" });
    const labels = slots.map((s) => at(s.start).setZone(ZONE).toFormat("HH:mm"));
    expect(labels.some((l) => l.startsWith("02:"))).toBe(false);
    // 01:00-04:00 local is only two real hours that night: 30-min service, 15-min steps.
    expect(labels).toEqual(["01:00", "01:15", "01:30", "01:45", "03:00", "03:15", "03:30"]);
  });

  it("offers the repeated hour twice on fall-back day", () => {
    const slots = findSlots(ctx("2026-10-25T00:00"), { serviceId: "short-cut", fromDate: "2026-11-01", toDate: "2026-11-01" });
    const oneAm = slots.filter((s) => at(s.start).setZone(ZONE).toFormat("HH:mm") === "01:00");
    expect(oneAm.map((s) => s.start)).toEqual(["2026-11-01T08:00:00Z", "2026-11-01T09:00:00Z"]);
    expect(slots).toHaveLength(15); // four real hours, a 30-minute service, every 15 minutes
  });

  it("computes appointment end in absolute time across the gap", () => {
    const check = evaluateSlot(ctx("2026-03-01T00:00"), { serviceId: "highlights", start: at("2026-03-08T01:00") });
    expect(check.ok).toBe(true);
    if (check.ok) expect(at(check.slot.end).setZone(ZONE).toFormat("HH:mm")).toBe("04:00");
  });
});

describe("evaluateSlot", () => {
  const now = at("2026-11-07T10:00");
  const s = settings();

  it("accepts a free slot and assigns a qualified stylist", () => {
    const check = evaluateSlot({ settings: s, appointments: [], now }, { serviceId: "color", start: at("2026-11-10T10:00") });
    expect(check.ok).toBe(true);
    if (check.ok) expect(["maya", "priya"]).toContain(check.slot.staffId);
  });

  it.each([
    ["before opening", "2026-11-10T08:45", "outside_hours"],
    ["ending after close", "2026-11-10T18:30", "outside_hours"],
    ["closed Monday", "2026-11-09T12:00", "closed"],
    ["closure date", "2026-11-26T12:00", "closed"],
    ["in the past", "2026-11-07T09:00", "past"],
    ["inside the lead time", "2026-11-07T11:00", "too_soon"],
    ["beyond the booking horizon", "2027-02-02T12:00", "too_far"],
  ])("rejects %s", (_label, start, problem) => {
    const check = evaluateSlot({ settings: s, appointments: [], now }, { serviceId: "cut-style", start: at(start) });
    expect(check).toEqual({ ok: false, problem });
  });

  it("rejects a staff member on their day off or for a service they don't do", () => {
    const ctx = { settings: s, appointments: [], now };
    expect(evaluateSlot(ctx, { serviceId: "short-cut", staffId: "jordan", start: at("2026-11-11T10:00") })).toEqual({
      ok: false,
      problem: "staff_unavailable",
    });
    expect(evaluateSlot(ctx, { serviceId: "color", staffId: "jordan", start: at("2026-11-10T10:00") })).toEqual({
      ok: false,
      problem: "staff_cannot_do_service",
    });
  });

  it("blocks overlaps including the cleanup buffer, per staff member", () => {
    const existing = appointment({ serviceId: "cut-style", staffId: "maya", start: "2026-11-10T18:00:00Z", end: "2026-11-10T19:00:00Z" });
    const ctx = { settings: s, appointments: [existing], now };
    // 11:00 local is inside Maya's 10-minute buffer after the 10:00-11:00 cut.
    expect(evaluateSlot(ctx, { serviceId: "short-cut", staffId: "maya", start: at("2026-11-10T11:00") })).toEqual({ ok: false, problem: "conflict" });
    expect(evaluateSlot(ctx, { serviceId: "short-cut", staffId: "maya", start: at("2026-11-10T11:15") }).ok).toBe(true);
    // Jordan is free at 10:00 even though Maya is not.
    const other = evaluateSlot(ctx, { serviceId: "short-cut", start: at("2026-11-10T10:00") });
    expect(other.ok && other.slot.staffId).toBe("jordan");
  });

  it("treats a cancelled appointment as free and can exclude the one being moved", () => {
    const cancelled = appointment({ serviceId: "color", staffId: "priya", start: "2026-11-10T18:00:00Z", end: "2026-11-10T19:30:00Z", status: "cancelled" });
    const moving = appointment({ serviceId: "color", staffId: "maya", start: "2026-11-10T18:00:00Z", end: "2026-11-10T19:30:00Z" });
    const ctx = { settings: s, appointments: [cancelled, moving], now };
    expect(evaluateSlot(ctx, { serviceId: "color", staffId: "priya", start: at("2026-11-10T10:00") }).ok).toBe(true);
    expect(evaluateSlot(ctx, { serviceId: "color", staffId: "maya", start: at("2026-11-10T10:30") }).ok).toBe(false);
    expect(evaluateSlot(ctx, { serviceId: "color", staffId: "maya", start: at("2026-11-10T10:30"), excludeAppointmentId: moving.id }).ok).toBe(true);
  });

  it("balances bookings across free staff", () => {
    const busy = appointment({ serviceId: "short-cut", staffId: "maya", start: "2026-11-10T17:00:00Z", end: "2026-11-10T17:30:00Z" });
    const check = evaluateSlot({ settings: s, appointments: [busy], now }, { serviceId: "short-cut", start: at("2026-11-10T14:00") });
    expect(check.ok && check.slot.staffId).toBe("jordan");
  });
});

describe("slot search", () => {
  const now = at("2026-11-07T10:00");
  const s = settings();

  it("respects wall-clock bounds and never offers a double booking", () => {
    const full = ["maya", "jordan"].map((staffId) =>
      appointment({ serviceId: "cut-style", staffId, start: "2026-11-10T22:00:00Z", end: "2026-11-10T23:00:00Z" }),
    );
    const slots = findSlots(
      { settings: s, appointments: full, now },
      { serviceId: "short-cut", fromDate: "2026-11-10", toDate: "2026-11-10", earliestMin: 13 * 60, latestMin: 16 * 60 },
    );
    const times = slots.map((x) => at(x.start).setZone(ZONE).toFormat("HH:mm"));
    // Both barbers are busy 14:00-15:00 plus a 10-minute buffer; 13:30 would run into it with its own buffer.
    expect(times).toEqual(["13:00", "13:15", "15:15", "15:30", "15:45", "16:00"]);
  });

  it("spreads offered slots instead of listing consecutive quarter hours", () => {
    const slots = findSlots({ settings: s, appointments: [], now }, { serviceId: "short-cut", fromDate: "2026-11-10", toDate: "2026-11-10" });
    const picked = spreadSlots(slots, 3).map((x) => at(x.start).setZone(ZONE).toFormat("HH:mm"));
    expect(picked).toEqual(["09:00", "10:30", "12:00"]);
  });

  it("suggests the nearest same-day times, then the same time on later days", () => {
    const blocks = ["maya", "jordan"].map((staffId) =>
      appointment({ serviceId: "cut-style", staffId, start: "2026-11-10T17:00:00Z", end: "2026-11-11T03:00:00Z" }),
    );
    const alt = suggestAlternatives({ settings: s, appointments: blocks, now }, { serviceId: "short-cut", requested: at("2026-11-10T15:00") });
    expect(alt.map((x) => localDate(x.start, ZONE))).toEqual(["2026-11-11", "2026-11-12", "2026-11-13"]);
    expect(alt.map((x) => at(x.start).setZone(ZONE).toFormat("HH:mm"))).toEqual(["15:00", "15:00", "15:00"]);
  });
});
