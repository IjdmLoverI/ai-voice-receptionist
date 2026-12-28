import type { BusinessSettings, Service } from "../domain/types";
import { normalizeUtterance, spokenDigitsToNumbers, titleCase } from "./normalize";

export type ServiceMatch = { serviceId: string } | { ambiguous: string[] };

function escape(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function phrases(service: Service): string[] {
  return [service.name, ...service.aliases].map((p) => normalizeUtterance(p));
}

/** Longest alias wins, so "beard trim" beats the generic "trim". */
export function matchService(text: string, settings: BusinessSettings): ServiceMatch | undefined {
  const s = normalizeUtterance(text);
  let best: { id: string; len: number } | undefined;
  for (const service of settings.services) {
    for (const phrase of phrases(service)) {
      if (phrase && new RegExp(`\\b${escape(phrase)}\\b`).test(s) && (!best || phrase.length > best.len)) {
        best = { id: service.id, len: phrase.length };
      }
    }
  }
  if (best) return { serviceId: best.id };
  if (/\b(hair ?cut|cut|trim)\b/.test(s)) {
    const cuts = settings.services.filter((sv) => /cut/i.test(sv.name)).map((sv) => sv.id);
    if (cuts.length === 1) return { serviceId: cuts[0]! };
    if (cuts.length > 1) return { ambiguous: cuts };
  }
  return undefined;
}

/** Resolves a service named by an id, a name or an alias (used by the tools, so LLM input can be loose). */
export function resolveServiceId(input: string, settings: BusinessSettings): string | undefined {
  const byId = settings.services.find((s) => s.id === input);
  if (byId) return byId.id;
  const match = matchService(input, settings);
  return match && "serviceId" in match ? match.serviceId : undefined;
}

export type StaffMatch = { staffId: string } | { anyone: true };

export function matchStaff(text: string, settings: BusinessSettings): StaffMatch | undefined {
  const s = normalizeUtterance(text);
  for (const staff of settings.staff) {
    if (new RegExp(`\\b${escape(staff.name.toLowerCase())}\\b`).test(s)) return { staffId: staff.id };
  }
  if (/\b(any ?one|any ?body|no preference|whoever|doesn't matter|does not matter|don't mind|whoever's free|anyone is fine)\b/.test(s)) {
    return { anyone: true };
  }
  return undefined;
}

export function resolveStaffId(input: string | undefined, settings: BusinessSettings): string | undefined {
  if (!input) return undefined;
  const byId = settings.staff.find((s) => s.id === input.toLowerCase());
  if (byId) return byId.id;
  const match = matchStaff(input, settings);
  return match && "staffId" in match ? match.staffId : undefined;
}

/** E.164 for US numbers (10 digits, or 11 with a leading 1) and explicit "+" international numbers. */
export function normalizePhone(raw: string): string | undefined {
  const plus = raw.trim().startsWith("+");
  const digits = raw.replace(/\D/g, "");
  if (plus && digits.length >= 8 && digits.length <= 15) return `+${digits}`;
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith("1")) return `+${digits}`;
  return undefined;
}

export function extractPhone(text: string, spoken = false): string | undefined {
  const source = spoken ? spokenDigitsToNumbers(text) : text;
  const candidates = source.match(/\+?\d[\d\s().-]{6,}\d/g) ?? [];
  for (const c of candidates) {
    const phone = normalizePhone(c);
    if (phone) return phone;
  }
  return undefined;
}

/** "(503) 555-0142" style for display; anything else unchanged. */
export function formatPhone(e164: string): string {
  const m = e164.match(/^\+1(\d{3})(\d{3})(\d{4})$/);
  return m ? `(${m[1]}) ${m[2]}-${m[3]}` : e164;
}

export function lastFour(phone: string): string {
  return phone.replace(/\D/g, "").slice(-4);
}

const NAME_STOP = new Set([
  "looking",
  "calling",
  "wondering",
  "trying",
  "hoping",
  "interested",
  "just",
  "here",
  "about",
  "for",
  "a",
  "an",
  "the",
  "not",
  "sorry",
  "good",
  "fine",
  "great",
  "okay",
  "ok",
  "available",
  "free",
  "going",
  "gonna",
  "so",
  "really",
  "afraid",
  "sure",
  "running",
  "late",
  "still",
  "also",
  "actually",
  "new",
  "booked",
  "able",
  "in",
  "on",
  "at",
  "with",
  "your",
  "my",
  "need",
  "want",
  "thinking",
  "wanting",
  "flexible",
  "after",
  "around",
  "done",
  "all",
  "back",
]);

const NOT_A_NAME =
  /\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday|today|tomorrow|morning|afternoon|evening|haircut|cut|color|colour|appointment|booking|highlights|trim|blowout|yes|no|okay)\b/i;

const NAME_TAIL = /\b(and|my|number|phone|calling|here|speaking|thanks|thank|please|from|it's|is)\b.*$/i;

function cleanName(raw: string): string | undefined {
  const cut = raw.replace(NAME_TAIL, "").replace(/[^a-z' -]/gi, " ").trim();
  const words = cut.split(/\s+/).filter(Boolean);
  if (words.length === 0 || words.length > 3) return undefined;
  if (NAME_STOP.has(words[0]!.toLowerCase())) return undefined;
  if (NOT_A_NAME.test(cut)) return undefined;
  if (words.length === 1 && words[0]!.length < 2) return undefined;
  return titleCase(words.join(" "));
}

/**
 * A caller name from "my name is Sam Rivera" and similar. With `expectName` the
 * whole short utterance is taken ("Sam Rivera", "it's Sam").
 */
export function extractName(text: string, expectName = false): string | undefined {
  const m = text.match(/\b(?:my name is|my name's|name is|name's|this is|it's|it is|i'm|i am|call me|under)\s+([a-z][a-z' -]{1,40})/i);
  if (m) {
    const name = cleanName(m[1]!);
    if (name) return name;
  }
  if (!expectName) return undefined;
  const stripped = text
    .replace(/^\s*(yes|yeah|sure|ok|okay|of course|it's|it is|sorry)[, ]+/i, "")
    .replace(/[.!?,]/g, " ")
    .trim();
  if (/\d/.test(stripped)) return undefined;
  return cleanName(stripped);
}

export function extractOrdinal(text: string): number | undefined {
  const s = normalizeUtterance(text);
  if (/\b(first available|first thing)\b/.test(s)) return undefined;
  const m = s.match(/\b(?:the )?(first|1st|second|2nd|third|3rd|last|earlier|earliest|later|latest|middle)\b(?: (?:one|1|option|time|slot|choice))?/);
  if (!m) return undefined;
  switch (m[1]) {
    case "first":
    case "1st":
    case "earlier":
    case "earliest":
      return 1;
    case "second":
    case "2nd":
    case "middle":
      return 2;
    case "third":
    case "3rd":
      return 3;
    default:
      return -1;
  }
}

export function extractConfirmationCode(text: string): string | undefined {
  const m = text.toUpperCase().match(/\b([A-Z]{2})[- ]?(\d{6}|\d{4})\b/);
  return m ? `${m[1]}-${m[2]}` : undefined;
}
