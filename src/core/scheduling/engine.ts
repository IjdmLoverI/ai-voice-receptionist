import { DateTime } from "luxon";
import type { Appointment, BusinessSettings, Service, StaffMember } from "../domain/types";
import { dayKeyOf, isoInstant, localDate, minutesOfDay, wallTime } from "./time";

export interface ScheduleContext {
  settings: BusinessSettings;
  appointments: Appointment[];
  now: DateTime;
}

export interface Slot {
  start: string;
  end: string;
  staffId: string;
}

export type SlotProblem =
  | "unknown_service"
  | "unknown_staff"
  | "staff_cannot_do_service"
  | "past"
  | "too_soon"
  | "too_far"
  | "closed"
  | "staff_unavailable"
  | "outside_hours"
  | "conflict";

export type SlotCheck = { ok: true; slot: Slot } | { ok: false; problem: SlotProblem };

export interface Window {
  start: DateTime;
  end: DateTime;
}

interface Block {
  start: number;
  end: number;
}

const MINUTE = 60_000;

export function findService(settings: BusinessSettings, serviceId: string): Service | undefined {
  return settings.services.find((s) => s.id === serviceId);
}

export function findStaff(settings: BusinessSettings, staffId: string): StaffMember | undefined {
  return settings.staff.find((s) => s.id === staffId);
}

/** Opening windows for a local date, as absolute instants. Empty when closed. */
export function openingWindows(settings: BusinessSettings, date: string): Window[] {
  const zone = settings.business.timeZone;
  if (settings.closures.some((c) => c.date === date)) return [];
  const day = DateTime.fromISO(date, { zone });
  if (!day.isValid) return [];
  const ranges = settings.hours[dayKeyOf(day)] ?? [];
  return ranges
    .map((r) => ({ start: wallTime(date, r.open, zone), end: wallTime(date, r.close, zone) }))
    .filter((w) => w.end > w.start);
}

function staffWorksOn(staff: StaffMember, date: string, zone: string): boolean {
  return !staff.daysOff.includes(dayKeyOf(DateTime.fromISO(date, { zone })));
}

function blocksFor(ctx: ScheduleContext, staffId: string, excludeAppointmentId?: string): Block[] {
  return ctx.appointments
    .filter((a) => a.status === "booked" && a.staffId === staffId && a.id !== excludeAppointmentId)
    .map((a) => {
      const buffer = findService(ctx.settings, a.serviceId)?.bufferAfterMin ?? 0;
      return { start: Date.parse(a.start), end: Date.parse(a.end) + buffer * MINUTE };
    });
}

function overlaps(a: Block, b: Block): boolean {
  return a.start < b.end && b.start < a.end;
}

function isFree(ctx: ScheduleContext, staffId: string, block: Block, excludeAppointmentId?: string): boolean {
  return blocksFor(ctx, staffId, excludeAppointmentId).every((b) => !overlaps(b, block));
}

function bookingsOnDate(ctx: ScheduleContext, staffId: string, date: string): number {
  const zone = ctx.settings.business.timeZone;
  return ctx.appointments.filter(
    (a) => a.status === "booked" && a.staffId === staffId && localDate(a.start, zone) === date,
  ).length;
}

export interface SlotRequest {
  serviceId: string;
  start: DateTime;
  staffId?: string;
  excludeAppointmentId?: string;
}

/**
 * Checks one requested start time. Problems are reported in a fixed order so the
 * caller hears the most useful reason first (closed before conflict, and so on).
 */
export function evaluateSlot(ctx: ScheduleContext, req: SlotRequest): SlotCheck {
  const { settings, now } = ctx;
  const zone = settings.business.timeZone;
  const service = findService(settings, req.serviceId);
  if (!service) return { ok: false, problem: "unknown_service" };

  let candidates = settings.staff.filter((s) => s.serviceIds.includes(service.id));
  if (req.staffId) {
    const staff = findStaff(settings, req.staffId);
    if (!staff) return { ok: false, problem: "unknown_staff" };
    if (!staff.serviceIds.includes(service.id)) return { ok: false, problem: "staff_cannot_do_service" };
    candidates = [staff];
  }

  const start = req.start.setZone(zone);
  const end = start.plus({ minutes: service.durationMin });
  if (start < now) return { ok: false, problem: "past" };
  if (start < now.plus({ minutes: settings.booking.minLeadMin })) return { ok: false, problem: "too_soon" };
  if (start > now.plus({ days: settings.booking.maxDaysAhead })) return { ok: false, problem: "too_far" };

  const date = localDate(start, zone);
  const windows = openingWindows(settings, date);
  if (windows.length === 0) return { ok: false, problem: "closed" };
  if (!windows.some((w) => start >= w.start && end <= w.end)) return { ok: false, problem: "outside_hours" };

  const working = candidates.filter((s) => staffWorksOn(s, date, zone));
  if (working.length === 0) return { ok: false, problem: "staff_unavailable" };

  const block = { start: start.toMillis(), end: end.toMillis() + service.bufferAfterMin * MINUTE };
  const free = working
    .filter((s) => isFree(ctx, s.id, block, req.excludeAppointmentId))
    .sort((a, b) => bookingsOnDate(ctx, a.id, date) - bookingsOnDate(ctx, b.id, date));
  const chosen = free[0];
  if (!chosen) return { ok: false, problem: "conflict" };
  return { ok: true, slot: { start: isoInstant(start), end: isoInstant(end), staffId: chosen.id } };
}

export interface SlotSearch {
  serviceId: string;
  staffId?: string;
  /** Inclusive local dates (yyyy-MM-dd). */
  fromDate: string;
  toDate: string;
  /** Wall-clock bounds for the start time, in minutes since midnight. */
  earliestMin?: number;
  latestMin?: number;
  excludeAppointmentId?: string;
  limit?: number;
}

/** All bookable start times in a date range, earliest first, one entry per start time. */
export function findSlots(ctx: ScheduleContext, search: SlotSearch): Slot[] {
  const { settings } = ctx;
  const zone = settings.business.timeZone;
  const service = findService(settings, search.serviceId);
  if (!service) return [];
  const step = settings.booking.slotStepMin;
  const limit = search.limit ?? 200;
  const slots: Slot[] = [];

  let day = DateTime.fromISO(search.fromDate, { zone });
  const last = DateTime.fromISO(search.toDate, { zone });
  for (; day <= last && slots.length < limit; day = day.plus({ days: 1 })) {
    const date = day.toISODate() ?? "";
    for (const w of openingWindows(settings, date)) {
      // Step in absolute time so DST days keep their real length.
      for (let t = w.start; t.plus({ minutes: service.durationMin }) <= w.end; t = t.plus({ minutes: step })) {
        const mins = minutesOfDay(t);
        if (search.earliestMin !== undefined && mins < search.earliestMin) continue;
        if (search.latestMin !== undefined && mins > search.latestMin) continue;
        const check = evaluateSlot(ctx, {
          serviceId: service.id,
          start: t,
          staffId: search.staffId,
          excludeAppointmentId: search.excludeAppointmentId,
        });
        if (check.ok) slots.push(check.slot);
        if (slots.length >= limit) break;
      }
    }
  }
  return slots;
}

/** Picks a few slots spread across the list so the caller hears real choices, not 9:00, 9:15, 9:30. */
export function spreadSlots(slots: Slot[], count: number, minGapMin = 90): Slot[] {
  const picked: Slot[] = [];
  for (const s of slots) {
    const last = picked[picked.length - 1];
    if (!last || Date.parse(s.start) - Date.parse(last.start) >= minGapMin * MINUTE) picked.push(s);
    if (picked.length === count) return picked;
  }
  for (const s of slots) {
    if (picked.length === count) break;
    if (!picked.includes(s)) picked.push(s);
  }
  return picked.sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
}

/** Nearest bookable times to a requested start: same day by distance, then the following days. */
export function suggestAlternatives(
  ctx: ScheduleContext,
  req: { serviceId: string; staffId?: string; requested: DateTime; excludeAppointmentId?: string },
  count = 3,
): Slot[] {
  const zone = ctx.settings.business.timeZone;
  const requested = req.requested.setZone(zone);
  const date = requested.toISODate() ?? "";
  const target = requested.toMillis();
  const sameDay = findSlots(ctx, {
    serviceId: req.serviceId,
    staffId: req.staffId,
    fromDate: date,
    toDate: date,
    excludeAppointmentId: req.excludeAppointmentId,
  }).sort((a, b) => Math.abs(Date.parse(a.start) - target) - Math.abs(Date.parse(b.start) - target));

  // Nearest first, then the nearest on the other side of the requested time, then by distance.
  const picked = sameDay.slice(0, 1);
  const first = picked[0];
  if (first && count > 1) {
    const firstIsEarlier = Date.parse(first.start) < target;
    const opposite = sameDay.find((s) => (Date.parse(s.start) < target) !== firstIsEarlier);
    if (opposite) picked.push(opposite);
    for (const s of sameDay) {
      if (picked.length >= count) break;
      if (!picked.includes(s)) picked.push(s);
    }
  }
  if (picked.length < count) {
    const wanted = minutesOfDay(requested);
    const later = findSlots(ctx, {
      serviceId: req.serviceId,
      staffId: req.staffId,
      fromDate: requested.plus({ days: 1 }).toISODate() ?? "",
      toDate: requested.plus({ days: 14 }).toISODate() ?? "",
      excludeAppointmentId: req.excludeAppointmentId,
    });
    // Prefer the same time of day on later dates, so "Tuesday at 3" suggests "Wednesday at 3".
    const byDay = new Map<string, Slot[]>();
    for (const s of later) {
      const d = localDate(s.start, zone);
      byDay.set(d, [...(byDay.get(d) ?? []), s]);
    }
    for (const daySlots of byDay.values()) {
      if (picked.length >= count) break;
      const best = [...daySlots].sort(
        (a, b) =>
          Math.abs(minutesOfDay(DateTime.fromISO(a.start, { zone })) - wanted) -
          Math.abs(minutesOfDay(DateTime.fromISO(b.start, { zone })) - wanted),
      )[0];
      if (best) picked.push(best);
    }
  }
  return picked.sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
}

export function describeProblem(problem: SlotProblem): string {
  switch (problem) {
    case "unknown_service":
      return "That service isn't on the menu.";
    case "unknown_staff":
      return "There is no team member by that name.";
    case "staff_cannot_do_service":
      return "That team member doesn't offer this service.";
    case "past":
      return "That time has already passed.";
    case "too_soon":
      return "That's too soon to book; appointments need some notice.";
    case "too_far":
      return "That's further out than the booking calendar goes.";
    case "closed":
      return "The salon is closed that day.";
    case "staff_unavailable":
      return "Nobody who does that service is working that day.";
    case "outside_hours":
      return "That time is outside opening hours.";
    case "conflict":
      return "That time is already taken.";
  }
}
