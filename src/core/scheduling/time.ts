import { DateTime } from "luxon";
import { DAY_KEYS, type DayKey } from "../domain/types";

export function toZone(instant: DateTime | string, zone: string): DateTime {
  const dt = typeof instant === "string" ? DateTime.fromISO(instant, { setZone: true }) : instant;
  return dt.setZone(zone);
}

/** Local calendar date (yyyy-MM-dd) of an instant in the business zone. */
export function localDate(instant: DateTime | string, zone: string): string {
  return toZone(instant, zone).toISODate() ?? "";
}

export function dayKeyOf(dt: DateTime): DayKey {
  return DAY_KEYS[dt.weekday - 1] as DayKey;
}

export function dayKeyOfDate(date: string, zone: string): DayKey {
  return dayKeyOf(DateTime.fromISO(date, { zone }));
}

/**
 * Instant for a wall-clock time on a local date. "24:00" means the start of the
 * next day. A time in a spring-forward gap moves forward (Luxon's rule); a time
 * that happens twice on fall-back day resolves to its first occurrence.
 */
export function wallTime(date: string, hhmm: string, zone: string): DateTime {
  const [h, m] = hhmm.split(":").map(Number) as [number, number];
  const day = DateTime.fromISO(date, { zone }).startOf("day");
  if (h === 24) return day.plus({ days: 1 });
  const dt = DateTime.fromObject({ year: day.year, month: day.month, day: day.day, hour: h, minute: m }, { zone });
  const options = dt.getPossibleOffsets();
  return options.length > 1 ? options.reduce((a, b) => (a.toMillis() <= b.toMillis() ? a : b)) : dt;
}

/** Minutes since local midnight on the wall clock. */
export function minutesOfDay(dt: DateTime): number {
  return dt.hour * 60 + dt.minute;
}

export function parseHhmm(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number) as [number, number];
  return h * 60 + m;
}

export function formatHhmm(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/** "Tuesday, November 10 at 3:00 PM" in the business zone. */
export function speakDateTime(instant: DateTime | string, zone: string): string {
  const dt = toZone(instant, zone);
  return `${dt.toFormat("cccc, LLLL d")} at ${speakTime(dt)}`;
}

export function speakDate(instant: DateTime | string, zone: string): string {
  return toZone(instant, zone).toFormat("cccc, LLLL d");
}

/** "3 PM", "3:30 PM", "noon". */
export function speakTime(dt: DateTime): string {
  if (dt.hour === 12 && dt.minute === 0) return "noon";
  return dt.minute === 0 ? dt.toFormat("h a") : dt.toFormat("h:mm a");
}

export function isoInstant(dt: DateTime): string {
  return dt.toUTC().toISO({ suppressMilliseconds: true }) ?? "";
}

export function isoWithOffset(dt: DateTime): string {
  return dt.toISO({ suppressMilliseconds: true }) ?? "";
}
