import { DateTime } from "luxon";
import { DAY_KEYS, type BusinessSettings, type DayKey, type TimeRange } from "../domain/types";
import { parseDateTime } from "../nlu/datetime";
import { matchService } from "../nlu/entities";
import { normalizeUtterance } from "../nlu/normalize";
import { dayKeyOf, speakTime, wallTime } from "../scheduling/time";

export interface KnowledgeHit {
  id: string;
  /** Short topic label, used in call summaries ("opening hours", "parking"). */
  title: string;
  answer: string;
  score: number;
}

const DAY_NAMES: Record<DayKey, string> = {
  mon: "Monday",
  tue: "Tuesday",
  wed: "Wednesday",
  thu: "Thursday",
  fri: "Friday",
  sat: "Saturday",
  sun: "Sunday",
};

const STOP = new Set(["the", "a", "an", "do", "you", "your", "is", "are", "what", "i", "can", "to", "of", "and", "my", "for", "it", "me", "we", "there", "have", "how", "does"]);

function stem(word: string): string {
  return word.replace(/'s$/, "").replace(/(ing|ed|es|s)$/, "");
}

function tokens(text: string): string[] {
  return normalizeUtterance(text)
    .split(/[^a-z0-9']+/)
    .filter((t) => t && !STOP.has(t))
    .map(stem);
}

function score(query: string, keywords: string[], extra = ""): number {
  const q = normalizeUtterance(query);
  const qTokens = new Set(tokens(query));
  let total = 0;
  for (const k of keywords) {
    const phrase = normalizeUtterance(k);
    if (phrase.includes(" ") && q.includes(phrase)) total += 3;
    else if (qTokens.has(stem(phrase))) total += 2;
  }
  for (const t of tokens(extra)) if (qTokens.has(t)) total += 0.5;
  return total;
}

function rangeText(ranges: TimeRange[], zone: string): string {
  return ranges
    .map((r) => {
      const ref = "2026-01-06";
      return `${speakTime(wallTime(ref, r.open, zone))} to ${speakTime(wallTime(ref, r.close, zone))}`;
    })
    .join(" and ");
}

/** "Tuesday to Friday 9 AM to 7 PM, Saturday 9 AM to 5 PM; closed Sunday and Monday." */
export function describeWeeklyHours(settings: BusinessSettings): string {
  const zone = settings.business.timeZone;
  const groups: { days: DayKey[]; text: string }[] = [];
  for (const day of DAY_KEYS) {
    const ranges = settings.hours[day] ?? [];
    const text = ranges.length ? rangeText(ranges, zone) : "closed";
    const last = groups[groups.length - 1];
    if (last && last.text === text) last.days.push(day);
    else groups.push({ days: [day], text });
  }
  const open = groups.filter((g) => g.text !== "closed");
  const closed = groups.filter((g) => g.text === "closed").flatMap((g) => g.days);
  const span = (days: DayKey[]) =>
    days.length === 1 ? DAY_NAMES[days[0]!] : `${DAY_NAMES[days[0]!]} to ${DAY_NAMES[days[days.length - 1]!]}`;
  const parts = open.map((g) => `${span(g.days)} ${g.text}`);
  const closedText = closed.length ? `; closed ${closed.map((d) => DAY_NAMES[d]).join(" and ")}` : "";
  return `We're open ${parts.join(", ")}${closedText}.`;
}

export function describeDayHours(settings: BusinessSettings, date: string): string {
  const zone = settings.business.timeZone;
  const day = DateTime.fromISO(date, { zone });
  const label = day.toFormat("cccc, LLLL d");
  const closure = settings.closures.find((c) => c.date === date);
  if (closure) return `We're closed on ${label} for ${closure.reason}.`;
  const ranges = settings.hours[dayKeyOf(day)] ?? [];
  if (!ranges.length) return `We're closed on ${DAY_NAMES[dayKeyOf(day)]}s.`;
  return `On ${label} we're open ${rangeText(ranges, zone)}.`;
}

function upcomingClosures(settings: BusinessSettings, now: DateTime): string {
  const soon = settings.closures.filter((c) => {
    const d = DateTime.fromISO(c.date, { zone: settings.business.timeZone });
    return d >= now.startOf("day") && d <= now.plus({ days: 30 });
  });
  if (!soon.length) return "";
  return ` Heads up: we're closed ${soon
    .map((c) => `${DateTime.fromISO(c.date).toFormat("cccc, LLLL d")} for ${c.reason}`)
    .join(", and ")}.`;
}

function durationText(minutes: number): string {
  if (minutes < 60) return `${minutes} minutes`;
  if (minutes === 60) return "an hour";
  if (minutes === 90) return "an hour and a half";
  if (minutes % 60 === 0) return `${minutes / 60} hours`;
  return `${Math.floor(minutes / 60)} hours and ${minutes % 60} minutes`;
}

function servicesText(settings: BusinessSettings): string {
  return `We offer ${settings.services.map((s) => `${s.name.toLowerCase()} for $${s.priceUsd}`).join(", ")}.`;
}

/**
 * Answers a business question from the settings (hours, address, prices, team)
 * and the FAQ entries, best match first. Used by `get_business_info` and the demo NLU.
 */
export function searchKnowledge(query: string, settings: BusinessSettings, now: DateTime): KnowledgeHit[] {
  const zone = settings.business.timeZone;
  const local = now.setZone(zone);
  const hits: KnowledgeHit[] = [];
  const q = normalizeUtterance(query);

  const hoursScore = score(query, ["hours", "open", "opening", "close", "closing", "closed", "what time", "how late", "holiday", "thanksgiving", "christmas"]);
  if (hoursScore > 0) {
    const when = parseDateTime(query, local);
    const answer = when.date
      ? describeDayHours(settings, when.date)
      : describeWeeklyHours(settings) + upcomingClosures(settings, local);
    hits.push({ id: "hours", title: "opening hours", answer, score: hoursScore + (when.date ? 1 : 0) });
  }

  const b = settings.business;
  const locationScore = score(query, ["where", "address", "located", "location", "directions", "find you", "near", "neighborhood"]);
  if (locationScore > 0) {
    hits.push({ id: "location", title: "the address", answer: `We're at ${b.address}.`, score: locationScore });
  }

  const priceScore = score(query, ["price", "prices", "cost", "how much", "charge", "rate", "expensive", "cheap"]);
  const serviceScore = score(query, ["services", "service", "offer", "menu", "do you do", "kind of"]);
  const service = matchService(query, settings);
  if (priceScore > 0 || serviceScore > 0 || (service && /\b(how long|take|long does)\b/.test(q))) {
    if (service && "serviceId" in service) {
      const s = settings.services.find((sv) => sv.id === service.serviceId)!;
      hits.push({
        id: `service:${s.id}`,
        title: `${s.name.toLowerCase()} pricing`,
        answer: `${s.name} costs $${s.priceUsd} and takes about ${durationText(s.durationMin)}. ${s.description}`,
        score: Math.max(priceScore, serviceScore) + 2,
      });
    } else {
      hits.push({ id: "services", title: "services and prices", answer: servicesText(settings), score: Math.max(priceScore, serviceScore) });
    }
  }

  const staffScore = score(query, ["who", "stylist", "stylists", "team", "staff", "barber", "colorist", ...settings.staff.map((s) => s.name)]);
  if (staffScore > 0 && /\b(who|stylist|team|staff|barber|colorist|work)\b/.test(q)) {
    hits.push({
      id: "team",
      title: "the team",
      answer: `Our team is ${settings.staff.map((s) => `${s.name}, ${s.role.toLowerCase()}`).join("; ")}.`,
      score: staffScore,
    });
  }

  const contactScore = score(query, ["email", "website", "web site", "phone number", "contact", "instagram"]);
  if (contactScore > 0) {
    hits.push({ id: "contact", title: "contact details", answer: `You can email ${b.email} or visit ${b.website}.`, score: contactScore });
  }

  for (const entry of settings.faq) {
    const s = score(query, entry.keywords, entry.question);
    if (s > 0) hits.push({ id: `faq:${entry.id}`, title: entry.id.replace(/-/g, " "), answer: entry.answer, score: s });
  }

  return hits.sort((a, b2) => b2.score - a.score);
}
