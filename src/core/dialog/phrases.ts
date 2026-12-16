import { DateTime } from "luxon";
import type { BusinessSettings } from "../domain/types";
import { speakTime } from "../scheduling/time";
import type { AppointmentView, SlotView } from "../tools/handlers";

export function joinOr(items: string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} or ${items[items.length - 1]}`;
}

export function joinAnd(items: string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

export function firstName(name: string): string {
  return name.split(/\s+/)[0] ?? name;
}

function local(slot: SlotView, zone: string): DateTime {
  return DateTime.fromISO(slot.start).setZone(zone);
}

/** "On Tuesday, November 10 I have 9 AM, 11:30 AM or 2:15 PM" or a list of full labels across days. */
export function describeOptions(slots: SlotView[], settings: BusinessSettings, withStaff = false): string {
  const zone = settings.business.timeZone;
  const days = new Set(slots.map((s) => local(s, zone).toISODate()));
  const staffSuffix = (s: SlotView) => (withStaff ? ` with ${s.staff}` : "");
  if (days.size === 1 && slots[0]) {
    const day = local(slots[0], zone).toFormat("cccc, LLLL d");
    return `On ${day} I have ${joinOr(slots.map((s) => `${speakTime(local(s, zone))}${staffSuffix(s)}`))}`;
  }
  return `I have ${joinOr(slots.map((s) => `${s.label}${staffSuffix(s)}`))}`;
}

export function serviceList(settings: BusinessSettings): string {
  return joinAnd(settings.services.slice(0, 6).map((s) => s.name.toLowerCase()));
}

export function describeAppointment(a: AppointmentView): string {
  return `${a.service.toLowerCase()} with ${a.staff} on ${a.label}`;
}

export function article(noun: string): string {
  return /^[aeiou]/i.test(noun) ? `an ${noun}` : `a ${noun}`;
}
