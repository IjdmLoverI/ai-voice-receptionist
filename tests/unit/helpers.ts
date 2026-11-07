import { DateTime } from "luxon";
import { OutboxSms } from "@/core/adapters/sms";
import { LocalCalendar } from "@/core/adapters/calendar";
import { demoBusinessSettings } from "@/core/demo/business";
import type { Appointment, BusinessSettings } from "@/core/domain/types";
import { MemoryStore, emptyDb } from "@/core/store/store";
import { createToolbox } from "@/core/tools/handlers";

export const ZONE = "America/Los_Angeles";

export function at(iso: string): DateTime {
  return DateTime.fromISO(iso, { zone: ZONE });
}

export function settings(patch: Partial<BusinessSettings> = {}): BusinessSettings {
  return { ...demoBusinessSettings(), ...patch };
}

let seq = 0;
export function appointment(partial: Partial<Appointment> & Pick<Appointment, "start" | "end" | "staffId" | "serviceId">): Appointment {
  seq += 1;
  return {
    id: `appt-${seq}`,
    code: `CF-${1000 + seq}`,
    customerName: "Test Person",
    customerPhone: "+15035550199",
    status: "booked",
    createdAt: "2026-11-01T00:00:00Z",
    updatedAt: "2026-11-01T00:00:00Z",
    history: [],
    ...partial,
  };
}

/** A toolbox on an in-memory store with a fixed clock. */
export function testToolbox(nowIso: string, s: BusinessSettings = settings(), appointments: Appointment[] = []) {
  const db = emptyDb(s, "2026-11-01T00:00:00Z");
  db.appointments = appointments;
  const store = new MemoryStore(db);
  let current = at(nowIso);
  const now = () => current;
  const toolbox = createToolbox({ store, sms: new OutboxSms(), calendar: new LocalCalendar(), now });
  return {
    store,
    toolbox,
    now,
    setNow(iso: string) {
      current = at(iso);
    },
  };
}
