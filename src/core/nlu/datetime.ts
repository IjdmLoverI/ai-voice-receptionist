import { DateTime } from "luxon";
import { ORDINAL_WORD_PATTERN, normalizeUtterance, ordinalWordValue } from "./normalize";

export type PartOfDay = "morning" | "afternoon" | "evening";

export interface ParsedDateTime {
  /** Local date in the business zone, yyyy-MM-dd. */
  date?: string;
  /** A span of days, for "next week" or "this weekend". */
  dateRange?: { from: string; to: string };
  /** Minutes since local midnight. */
  time?: number;
  /** False when the meridiem was inferred ("at 3" -> 3 PM). */
  explicitMeridiem?: boolean;
  partOfDay?: PartOfDay;
  earliestMin?: number;
  latestMin?: number;
  firstAvailable?: boolean;
}

export interface ParseOptions {
  /** When the agent just asked for a time, a bare "3" or "four thirty" counts as one. */
  expectTime?: boolean;
}

const WEEKDAYS: Record<string, number> = {
  monday: 1,
  mon: 1,
  tuesday: 2,
  tue: 2,
  tues: 2,
  wednesday: 3,
  wed: 3,
  thursday: 4,
  thu: 4,
  thur: 4,
  thurs: 4,
  friday: 5,
  fri: 5,
  saturday: 6,
  sat: 6,
  sunday: 7,
  sun: 7,
};

const MONTHS: Record<string, number> = {
  january: 1,
  jan: 1,
  february: 2,
  feb: 2,
  march: 3,
  mar: 3,
  april: 4,
  apr: 4,
  may: 5,
  june: 6,
  jun: 6,
  july: 7,
  jul: 7,
  august: 8,
  aug: 8,
  september: 9,
  sept: 9,
  sep: 9,
  october: 10,
  oct: 10,
  november: 11,
  nov: 11,
  december: 12,
  dec: 12,
};

const WEEKDAY_ALT = "monday|tuesday|wednesday|thursday|friday|saturday|sunday|tues|thurs|thur|mon|tue|wed|thu|fri|sat";
const MONTH_ALT = "january|february|march|april|may|june|july|august|september|october|november|december|sept|jan|feb|mar|apr|jun|jul|aug|sep|oct|nov|dec";
const DAY_NUM = `(\\d{1,2})(?:st|nd|rd|th)?|(${ORDINAL_WORD_PATTERN})`;

const PART_BOUNDS: Record<PartOfDay, { earliest?: number; latest?: number }> = {
  morning: { latest: 11 * 60 + 59 },
  afternoon: { earliest: 12 * 60, latest: 16 * 60 + 59 },
  evening: { earliest: 17 * 60 },
};

export function partOfDayBounds(part: PartOfDay): { earliest?: number; latest?: number } {
  return PART_BOUNDS[part];
}

function iso(dt: DateTime): string {
  return dt.toISODate() ?? "";
}

function dayValue(num: string | undefined, word: string | undefined): number | undefined {
  if (num) return Number(num);
  if (word) return ordinalWordValue(word);
  return undefined;
}

/** A month/day without a year is the next one on or after today. */
function upcomingDate(today: DateTime, month: number, day: number, year?: number): DateTime | undefined {
  let dt = DateTime.fromObject({ year: year ?? today.year, month, day }, { zone: today.zone });
  if (!dt.isValid) return undefined;
  if (!year && dt < today.startOf("day")) dt = dt.plus({ years: 1 });
  return dt;
}

function nextWeekday(today: DateTime, weekday: number, strictlyAfter: boolean): DateTime {
  let delta = (weekday - today.weekday + 7) % 7;
  if (delta === 0 && strictlyAfter) delta = 7;
  return today.plus({ days: delta });
}

function parseDate(s: string, today: DateTime): Pick<ParsedDateTime, "date" | "dateRange" | "partOfDay"> {
  let m: RegExpMatchArray | null;

  if ((m = s.match(/\b(\d{4})-(\d{2})-(\d{2})\b/))) {
    const dt = DateTime.fromObject({ year: +m[1]!, month: +m[2]!, day: +m[3]! }, { zone: today.zone });
    if (dt.isValid) return { date: iso(dt) };
  }
  if ((m = s.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/))) {
    const year = m[3] ? (m[3].length === 2 ? 2000 + +m[3] : +m[3]) : undefined;
    const dt = upcomingDate(today, +m[1]!, +m[2]!, year);
    if (dt) return { date: iso(dt) };
  }
  const monthFirst = new RegExp(`\\b(${MONTH_ALT})\\.? (?:the )?(?:${DAY_NUM})\\b(?:,? (\\d{4}))?`);
  if ((m = s.match(monthFirst))) {
    const day = dayValue(m[2], m[3]);
    if (day) {
      const dt = upcomingDate(today, MONTHS[m[1]!]!, day, m[4] ? +m[4] : undefined);
      if (dt) return { date: iso(dt) };
    }
  }
  const dayFirst = new RegExp(`\\b(?:the )?(?:${DAY_NUM}) of (${MONTH_ALT})\\b`);
  if ((m = s.match(dayFirst))) {
    const day = dayValue(m[1], m[2]);
    if (day) {
      const dt = upcomingDate(today, MONTHS[m[3]!]!, day);
      if (dt) return { date: iso(dt) };
    }
  }
  if (/\bday after tomorrow\b/.test(s)) return { date: iso(today.plus({ days: 2 })) };
  if (/\btomorrow\b/.test(s)) return { date: iso(today.plus({ days: 1 })) };
  if (/\btonight\b/.test(s)) return { date: iso(today), partOfDay: "evening" };
  if (/\b(today|this (morning|afternoon|evening))\b/.test(s)) return { date: iso(today) };
  if ((m = s.match(/\bin (\d{1,2}|a|an) (day|days|week|weeks)\b/))) {
    const n = m[1] === "a" || m[1] === "an" ? 1 : +m[1]!;
    const days = m[2]!.startsWith("week") ? n * 7 : n;
    return { date: iso(today.plus({ days })) };
  }
  if (/\ba week from (today|now)\b/.test(s)) return { date: iso(today.plus({ days: 7 })) };

  // "on the 14th" / "Saturday the 21st": a day number wins over a weekday; this month, or next if it has passed.
  const bareDay = new RegExp(`\\b(?:on )?the (?:${DAY_NUM})\\b(?! (?:one|1|option|slot|time|choice|available))`);
  if ((m = s.match(bareDay))) {
    const day = dayValue(m[1], m[2]);
    if (day && day >= 1 && day <= 31 && (m[1] || (day ?? 0) > 3 || /\bon the\b/.test(m[0]))) {
      let dt = DateTime.fromObject({ year: today.year, month: today.month, day }, { zone: today.zone });
      if (!dt.isValid || dt < today.startOf("day")) {
        const next = today.plus({ months: 1 });
        dt = DateTime.fromObject({ year: next.year, month: next.month, day }, { zone: today.zone });
      }
      if (dt.isValid) return { date: iso(dt) };
    }
  }

  const weekday = new RegExp(`\\b(?:(this|next|coming|on|this coming) )?(${WEEKDAY_ALT})\\b( after next)?`);
  if ((m = s.match(weekday))) {
    const target = WEEKDAYS[m[2]!]!;
    let dt = nextWeekday(today, target, m[1] === "next");
    if (m[3]) dt = dt.plus({ days: 7 });
    return { date: iso(dt) };
  }

  if (/\bnext weekend\b/.test(s)) {
    const sat = nextWeekday(today, 6, true).plus({ days: today.weekday === 6 || today.weekday === 7 ? 0 : 7 });
    return { dateRange: { from: iso(sat), to: iso(sat.plus({ days: 1 })) } };
  }
  if (/\b(this |the )?weekend\b/.test(s)) {
    const sat = today.weekday === 7 ? today : nextWeekday(today, 6, false);
    return { dateRange: { from: iso(sat), to: iso(today.weekday === 7 ? today : sat.plus({ days: 1 })) } };
  }
  if (/\bnext week\b/.test(s)) {
    const monday = today.startOf("week").plus({ weeks: 1 });
    return { dateRange: { from: iso(monday), to: iso(monday.plus({ days: 6 })) } };
  }
  if (/\b(this week|later this week)\b/.test(s)) {
    return { dateRange: { from: iso(today), to: iso(today.endOf("week")) } };
  }

  return {};
}

function inferMeridiem(hour: number): number {
  // Salon hours are daytime: "at 3" means 3 PM, "at 9" means 9 AM.
  if (hour === 12) return 12;
  if (hour >= 1 && hour <= 7) return hour + 12;
  return hour;
}

function toMinutes(hour: number, minute: number, meridiem?: string): { minutes: number; explicit: boolean } | undefined {
  if (minute < 0 || minute > 59) return undefined;
  if (meridiem) {
    if (hour < 1 || hour > 12) return undefined;
    const h = (hour % 12) + (meridiem === "pm" ? 12 : 0);
    return { minutes: h * 60 + minute, explicit: true };
  }
  if (hour > 12 && hour <= 23) return { minutes: hour * 60 + minute, explicit: true };
  if (hour < 1 || hour > 12) return undefined;
  return { minutes: inferMeridiem(hour) * 60 + minute, explicit: false };
}

interface TimeHit {
  minutes: number;
  explicit: boolean;
}

function parseClock(s: string, expectTime: boolean): TimeHit | undefined {
  let m: RegExpMatchArray | null;
  if (/\b(noon|midday|12 noon)\b/.test(s)) return { minutes: 12 * 60, explicit: true };
  if ((m = s.match(/\b(\d{1,2})(?::(\d{2})| (\d{2}))? in the (morning|afternoon|evening)\b/))) {
    return toMinutes(+m[1]!, +(m[2] ?? m[3] ?? 0), m[4] === "morning" ? "am" : "pm");
  }
  if ((m = s.match(/\bhalf (?:past )?(\d{1,2})\b/))) return toMinutes(+m[1]!, 30);
  if ((m = s.match(/\bquarter past (\d{1,2})\b/))) return toMinutes(+m[1]!, 15);
  if ((m = s.match(/\bquarter (?:to|till|til|of) (\d{1,2})\b/))) {
    const t = toMinutes(+m[1]!, 0);
    return t && { minutes: t.minutes - 15, explicit: t.explicit };
  }
  if ((m = s.match(/\b(\d{1,2}):(\d{2})(?: ?([ap]m))?\b/))) return toMinutes(+m[1]!, +m[2]!, m[3]);
  if ((m = s.match(/\b(\d{1,2}) (\d{2}) ?([ap]m)\b/))) return toMinutes(+m[1]!, +m[2]!, m[3]);
  if ((m = s.match(/\b(\d{1,2}) ?([ap]m)\b/))) return toMinutes(+m[1]!, 0, m[2]);
  if ((m = s.match(/\b(?:at|around|about|for|by|say|maybe|how about|until) (\d{1,2})(?: (\d{2}))?(?:ish)?\b(?![\d/:])/))) {
    const minute = m[2] ? +m[2] : 0;
    if (!m[2] || minute % 5 === 0) return toMinutes(+m[1]!, minute);
  }
  if (expectTime) {
    if ((m = s.match(/(?:^|\s)(\d{1,2})(?: (\d{2}))?(?:ish)?(?=\s|$)(?![\d/:])/))) {
      const minute = m[2] ? +m[2] : 0;
      if (!m[2] || minute % 5 === 0) return toMinutes(+m[1]!, minute);
    }
  }
  return undefined;
}

function hourBound(text: string): number | undefined {
  if (/^(noon|lunch)$/.test(text)) return 12 * 60;
  const m = text.match(/^(\d{1,2})(?::(\d{2}))?(?: ?([ap]m))?$/);
  if (!m) return undefined;
  return toMinutes(+m[1]!, m[2] ? +m[2] : 0, m[3])?.minutes;
}

/**
 * Natural date/time parsing for the demo NLU, relative to `now` in the business
 * zone. Rules: a bare or "this" weekday is the next one on or after today;
 * "next <weekday>" is the next one strictly after today.
 */
export function parseDateTime(text: string, now: DateTime, options: ParseOptions = {}): ParsedDateTime {
  const s = normalizeUtterance(text);
  const today = now.startOf("day");
  const result: ParsedDateTime = { ...parseDate(s, today) };

  if (/\b(first available|earliest|soonest|as soon as possible|asap|next available|first opening|whenever)\b/.test(s)) {
    result.firstAvailable = true;
  }

  let m: RegExpMatchArray | null;
  const boundAlt = "noon|lunch|\\d{1,2}(?::\\d{2})?(?: ?[ap]m)?";
  if ((m = s.match(new RegExp(`\\b(?:after|later than|from) (${boundAlt})\\b`)))) {
    result.earliestMin = hourBound(m[1]!);
  }
  if ((m = s.match(new RegExp(`\\b(?:before|earlier than|no later than) (${boundAlt})\\b`)))) {
    const bound = hourBound(m[1]!);
    if (bound !== undefined) result.latestMin = bound - 1;
  }
  if (/\bafter work\b/.test(s)) result.earliestMin = 17 * 60;

  if (/\b(morning|first thing|early)\b/.test(s)) result.partOfDay = "morning";
  else if (/\blate afternoon\b/.test(s)) {
    result.partOfDay = "afternoon";
    result.earliestMin ??= 15 * 60;
  } else if (/\b(afternoon|lunchtime)\b/.test(s)) result.partOfDay = "afternoon";
  else if (/\b(evening|tonight)\b/.test(s)) result.partOfDay = "evening";

  const withoutBounds = s.replace(new RegExp(`\\b(?:after|later than|from|before|earlier than|no later than) (${boundAlt})\\b`, "g"), " ");
  const clock = parseClock(withoutBounds, options.expectTime ?? false);
  if (clock) {
    let minutes = clock.minutes;
    // "3 in the morning" style corrections for an inferred meridiem.
    if (!clock.explicit && result.partOfDay === "morning" && minutes >= 13 * 60) minutes -= 12 * 60;
    if (!clock.explicit && result.partOfDay === "evening" && minutes < 12 * 60) minutes += 12 * 60;
    result.time = minutes;
    result.explicitMeridiem = clock.explicit;
  }
  return result;
}

export function hasDateOrTime(p: ParsedDateTime): boolean {
  return Boolean(
    p.date || p.dateRange || p.time !== undefined || p.partOfDay || p.earliestMin !== undefined || p.latestMin !== undefined || p.firstAvailable,
  );
}
