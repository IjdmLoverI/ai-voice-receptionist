import { randomUUID } from "node:crypto";
import { DateTime } from "luxon";
import { Agent } from "../agent/agent";
import { LocalCalendar } from "../adapters/calendar";
import { OutboxSms } from "../adapters/sms";
import { DemoBrain } from "../dialog/policy";
import type { Appointment, BusinessSettings, Channel, DayKey } from "../domain/types";
import { evaluateSlot, findService, openingWindows } from "../scheduling/engine";
import { dayKeyOf, isoInstant, wallTime } from "../scheduling/time";
import { emptyDb, type Store } from "../store/store";
import { createToolbox } from "../tools/handlers";
import { demoBusinessSettings } from "./business";

interface SpokenDay {
  phrase: string;
}

interface ScriptHelpers {
  /** The first open day at least `minDays` after the call, spoken the way a caller would say it. */
  day(minDays: number, notOn?: DayKey[]): SpokenDay;
}

type Line = string | ((h: ScriptHelpers) => string);

interface Script {
  /** Index into the recent open days, 0 = the most recent. */
  day: number;
  time: string;
  channel: Channel;
  from?: string;
  lines: Line[];
}

/** Fictional callers; numbers are in the 555-01xx range reserved for fiction. */
const SCRIPTS: Script[] = [
  {
    day: 4,
    time: "10:12",
    channel: "web",
    lines: [
      (h) => `Hi! I'd like to book partial highlights with Priya on ${h.day(8, ["thu"]).phrase} at 10am`,
      "Yes please",
      "Nora Patel",
      "503 555 0134",
      "No, that's everything. Thank you!",
    ],
  },
  { day: 4, time: "13:40", channel: "web", lines: ["Hi, what time do you close on Thursday?", "And is there parking nearby?", "Great, thanks so much. Bye!"] },
  {
    day: 3,
    time: "09:05",
    channel: "phone",
    from: "+15035550148",
    lines: [
      (h) => `Hey, can I get a short haircut on ${h.day(2, ["wed"]).phrase} at 4:30 in the afternoon?`,
      "Yes",
      "It's Marcus Lee",
      "Yes, that number is fine",
      "That's all, thanks",
    ],
  },
  {
    day: 3,
    time: "15:20",
    channel: "web",
    lines: ["Can I leave a message for Maya?", "I'd like to ask about bridal hair for a wedding in June", "Tom Becker", "503 555 0156", "No, that's it. Thanks!"],
  },
  {
    day: 2,
    time: "11:00",
    channel: "web",
    lines: ["Hi, I need to reschedule my appointment", "503-555-0134", (h) => `How about ${h.day(8, ["thu"]).phrase} at 11am?`, "Yes, perfect", "No thanks, bye"],
  },
  {
    day: 1,
    time: "09:40",
    channel: "phone",
    from: "+15035550162",
    lines: ["Hi, I have to cancel my appointment, something came up", "Yes please", "Not right now, thanks", "Bye"],
  },
  {
    day: 1,
    time: "12:30",
    channel: "web",
    lines: ["I'm really frustrated, my color came out terrible and I want to speak to someone"],
  },
  {
    day: 0,
    time: "10:30",
    channel: "web",
    lines: [
      "Hi there, I need a haircut",
      "Haircut and style please",
      (h) => `${h.day(2).phrase} afternoon`,
      "The second one works",
      "Yes",
      "Hannah Brooks",
      "It's 503 555 0171",
      "Nope, that's all",
    ],
  },
  { day: 0, time: "16:05", channel: "web", lines: [] },
  {
    day: 0,
    time: "11:20",
    channel: "phone",
    from: "+15035550187",
    lines: [
      "How much is a kids cut?",
      (h) => `Can I book a beard trim with Jordan on ${h.day(1, ["wed"]).phrase} at 1pm?`,
      "Yes",
      "Diego Ramirez",
      "Yes",
      "Thanks, bye!",
    ],
  },
];

/** Bookings made at the front desk, so the calendar looks like a working week. Offsets are days from today. */
const FRONT_DESK: [number, string, string, string, string, string][] = [
  [0, "15:30", "blowout", "priya", "Grace Kim", "+15035550111"],
  [1, "09:30", "color", "priya", "Owen Fischer", "+15035550112"],
  [1, "11:00", "cut-style", "maya", "Lila Moreno", "+15035550113"],
  [1, "13:30", "short-cut", "jordan", "Ben Carter", "+15035550114"],
  [2, "10:00", "kids-cut", "jordan", "Sofia Rossi", "+15035550115"],
  [2, "12:00", "highlights", "maya", "Jamal Wright", "+15035550116"],
  [2, "16:30", "beard", "jordan", "Chris Novak", "+15035550117"],
  [3, "09:00", "cut-style", "priya", "Mei Tanaka", "+15035550118"],
  [3, "14:00", "color", "maya", "Isla Brennan", "+15035550119"],
  [4, "10:30", "blowout", "maya", "Ravi Iyer", "+15035550120"],
  [4, "17:00", "short-cut", "jordan", "Ana Petrova", "+15035550121"],
  [5, "11:30", "cut-style", "jordan", "Leo Martins", "+15035550122"],
  [5, "13:00", "highlights", "priya", "Zoe Adams", "+15035550123"],
  [6, "09:15", "short-cut", "maya", "Sam Okoro", "+15035550124"],
  [6, "12:45", "color", "priya", "Ivy Chen", "+15035550125"],
  [7, "10:00", "cut-style", "maya", "Noah Berg", "+15035550126"],
  [8, "16:00", "blowout", "jordan", "Ella Ward", "+15035550127"],
  [9, "11:15", "highlights", "maya", "Maya Lopez", "+15035550128"],
  [3, "16:30", "short-cut", "jordan", "Kai Johnson", "+15035550129"],
  [4, "13:15", "cut-style", "priya", "Ruth Alvarez", "+15035550130"],
  [6, "16:15", "beard", "jordan", "Felix Wagner", "+15035550131"],
  [7, "13:30", "color", "priya", "Nadia Haddad", "+15035550132"],
  [8, "10:30", "cut-style", "maya", "Peter Lund", "+15035550133"],
  [9, "14:00", "short-cut", "jordan", "Tara Singh", "+15035550135"],
  [10, "11:00", "blowout", "priya", "Ian Moss", "+15035550136"],
  [11, "09:30", "cut-style", "maya", "Lucy Hart", "+15035550137"],
  [12, "14:30", "highlights", "priya", "Omar Said", "+15035550138"],
  [13, "10:15", "short-cut", "maya", "Elif Demir", "+15035550139"],
];

function isOpen(settings: BusinessSettings, day: DateTime): boolean {
  return openingWindows(settings, day.toISODate()!).length > 0;
}

function spokenDay(callDay: DateTime, target: DateTime): string {
  const diff = Math.round(target.startOf("day").diff(callDay.startOf("day"), "days").days);
  if (diff === 1) return "tomorrow";
  if (diff < 7) return target.toFormat("cccc");
  return `${target.toFormat("cccc")} the ${target.toFormat("d")}${ordinalSuffix(target.day)}`;
}

function ordinalSuffix(n: number): string {
  if (n % 100 >= 11 && n % 100 <= 13) return "th";
  return ["th", "st", "nd", "rd"][n % 10] ?? "th";
}

/** The most recent open days before today (plus today once it has been open for a while). */
function recentOpenDays(settings: BusinessSettings, now: DateTime, count: number): DateTime[] {
  const days: DateTime[] = [];
  const today = now.startOf("day");
  const windows = openingWindows(settings, today.toISODate()!);
  if (windows[0] && now > windows[0].start.plus({ hours: 8 })) days.push(today);
  for (let d = today.minus({ days: 1 }); days.length < count; d = d.minus({ days: 1 })) {
    if (isOpen(settings, d)) days.push(d);
  }
  return days;
}

function words(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

export interface SeedResult {
  calls: number;
  appointments: number;
}

/**
 * Replays scripted calls through the real demo agent with a moving clock, then
 * adds front-desk bookings. Everything on the dashboard comes from real tool calls.
 */
export async function seedDemoData(store: Store, now: DateTime, settings: BusinessSettings = demoBusinessSettings()): Promise<SeedResult> {
  const zone = settings.business.timeZone;
  const local = now.setZone(zone);
  await store.update((db) => {
    Object.assign(db, emptyDb(settings, isoInstant(local)));
  });

  let clock: DateTime = local;
  const toolbox = createToolbox({ store, sms: new OutboxSms(), calendar: new LocalCalendar(), now: () => clock });
  const agent = new Agent({ store, toolbox, brain: new DemoBrain(), now: () => clock });
  const openDays = recentOpenDays(settings, local, 5);

  // The cancellation script needs a booking to cancel.
  const cancelDay = openDays[1]!;
  let elena = cancelDay.plus({ days: 2 });
  while (!isOpen(settings, elena)) elena = elena.plus({ days: 1 });
  const elenaStart = wallTime(elena.toISODate()!, "14:00", zone);
  await store.update((db) => {
    db.appointments.push(frontDeskAppointment(settings, "blowout", "maya", elenaStart, "Elena Garcia", "+15035550162", cancelDay.minus({ days: 3 })));
  });

  const ordered = SCRIPTS.map((s) => ({ ...s, start: wallTime(openDays[s.day]!.toISODate()!, s.time, zone) }))
    .filter((s) => s.start < local)
    .sort((a, b) => a.start.toMillis() - b.start.toMillis());

  for (const script of ordered) {
    clock = script.start;
    const helpers: ScriptHelpers = {
      day(minDays, notOn = []) {
        let d = script.start.plus({ days: minDays });
        while (!isOpen(settings, d) || notOn.includes(dayKeyOf(d))) d = d.plus({ days: 1 });
        return { phrase: spokenDay(script.start, d) };
      },
    };
    const { call, greeting } = await agent.startCall({ channel: script.channel, from: script.from });
    let lastAgent = greeting.text;
    for (const line of script.lines) {
      const text = typeof line === "string" ? line : line(helpers);
      clock = clock.plus({ milliseconds: 1500 + words(lastAgent) * 380 + words(text) * 330 });
      const result = await agent.handleTurn(call.id, { text });
      lastAgent = result.agentTurn.text;
      if (result.ended) break;
    }
    clock = clock.plus({ milliseconds: 1200 + words(lastAgent) * 380 });
    await agent.endCall(call.id);
  }

  await store.update((db) => {
    for (const [offset, time, serviceId, staffId, name, phone] of FRONT_DESK) {
      const start = wallTime(local.plus({ days: offset }).toISODate()!, time, zone);
      const check = evaluateSlot({ settings, appointments: db.appointments, now: local }, { serviceId, staffId, start });
      if (!check.ok) continue;
      db.appointments.push(frontDeskAppointment(settings, serviceId, staffId, start, name, phone, local.minus({ days: 6 - (offset % 5) })));
    }
    db.meta.seededAt = isoInstant(local);
  });

  return store.read((db) => ({ calls: db.calls.length, appointments: db.appointments.length }));
}

function frontDeskAppointment(
  settings: BusinessSettings,
  serviceId: string,
  staffId: string,
  start: DateTime,
  customerName: string,
  customerPhone: string,
  createdAt: DateTime,
): Appointment {
  const service = findService(settings, serviceId)!;
  const created = isoInstant(createdAt);
  return {
    id: randomUUID(),
    code: `CF-${String(100_000 + (Math.abs(hash(customerName + start.toISO())) % 900_000))}`,
    serviceId,
    staffId,
    start: isoInstant(start),
    end: isoInstant(start.plus({ minutes: service.durationMin })),
    customerName,
    customerPhone,
    status: "booked",
    createdAt: created,
    updatedAt: created,
    history: [{ at: created, action: "booked", detail: "Booked at the front desk." }],
  };
}

function hash(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return h;
}
