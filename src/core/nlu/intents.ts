import type { DateTime } from "luxon";
import type { BusinessSettings } from "../domain/types";
import { searchKnowledge, type KnowledgeHit } from "../knowledge/kb";
import { hasDateOrTime, parseDateTime, type ParsedDateTime } from "./datetime";
import {
  extractConfirmationCode,
  extractName,
  extractOrdinal,
  extractPhone,
  matchService,
  matchStaff,
  type ServiceMatch,
  type StaffMatch,
} from "./entities";
import { normalizeUtterance } from "./normalize";

export type Intent =
  | "transfer"
  | "cancel"
  | "reschedule"
  | "message"
  | "book"
  | "faq"
  | "goodbye"
  | "thanks"
  | "greeting"
  | "unknown";

export type Expectation = "service" | "date" | "time" | "slot" | "name" | "phone" | "message" | "confirm" | "choice" | "anything_else";

export interface Understanding {
  text: string;
  normalized: string;
  intent: Intent;
  intents: Intent[];
  affirm: boolean;
  deny: boolean;
  abort: boolean;
  service?: ServiceMatch;
  staff?: StaffMatch;
  when: ParsedDateTime;
  name?: string;
  phone?: string;
  ordinal?: number;
  code?: string;
  knowledge: KnowledgeHit[];
}

const RULES: [Intent, RegExp][] = [
  [
    "transfer",
    /\b(real person|human being|a human|an actual person|operator|representative|front desk|transfer me|put me through|someone (?:real|in person)|speak (?:to|with) (?:a|an|the|someone|somebody|staff)|talk to (?:a|an|the|someone|somebody|staff)|talk with (?:a|someone)|connect me)\b/,
  ],
  ["cancel", /\b(cancel(?! (?:that|this) message)|can'?t make it|cannot make it|won'?t be able to make|unable to make|call off)\b/],
  [
    "reschedule",
    /\b(reschedule|re-schedule|move my|move the|move it|push (?:it|my|the) back|change (?:my|the) (?:appointment|booking|time)|different (?:day|time)|switch (?:my|the) appointment|bump (?:it|my))\b/,
  ],
  ["message", /\b((?:leave|take|pass on|give) (?:a |her |him |them )?message|message for|call me back|callback|call back|get back to me|have (?:someone|somebody|her|him|them|\w+) call)\b/],
  [
    "book",
    /\b(book|booking|appointment|appt|schedule|reserve|reservation|come in|fit me in|squeeze me in|any openings?|openings?|availability|available|any (?:time|times|spots?|slots?)|do you have (?:anything|any|something|time)|get (?:a|an|my) (?:\w+ ){0,2}(?:cut|haircut|trim|color|colour|highlights|blowout))\b/,
  ],
  ["goodbye", /\b(bye|goodbye|that's all|that is all|that's it|thats it|that'll be all|nothing else|all set|i'm good|i am good|i'm done|have a (?:good|great|nice) (?:day|one|night|evening))\b/],
  ["thanks", /\b(thank you|thanks|thx|appreciate it)\b/],
  ["greeting", /^(hi|hello|hey|good (?:morning|afternoon|evening))\b/],
];

const AFFIRM =
  /^(yes|yeah|yep|yup|ya|sure|correct|right|exactly|absolutely|definitely|perfect|ok|okay|alright|great|sounds good|that works|that's right|that is right|that's correct|please|please do|go ahead|do it|book it|of course|uh huh|mhm|confirm|works for me|lovely)\b/;
const AFFIRM_ANYWHERE = /\b(sounds good|that works|works for me|that's (?:right|correct|perfect|great|fine)|go ahead|book it|let's do (?:it|that)|yes please)\b/;
const DENY = /^(no|nope|nah|not really|not right now|not now|not today|maybe later|negative|wrong|that's wrong|that's not right|not quite|actually no|neither|i'm okay|i'm ok|i'm fine)\b/;
const ABORT = /\b(never ?mind|forget it|forget about it|scratch that|start over|cancel that|stop)\b/;

const QUESTION_CUE = /\b(what|when|where|how|do you|does|is there|are you|can i|which)\b/;

/** Deterministic NLU for demo mode: one primary intent plus every slot it can find. */
export function understand(
  text: string,
  settings: BusinessSettings,
  now: DateTime,
  expecting?: Expectation,
): Understanding {
  const normalized = normalizeUtterance(text);
  const intents = RULES.filter(([, re]) => re.test(normalized)).map(([intent]) => intent);
  const staffNames = settings.staff.map((s) => s.name.toLowerCase()).join("|");
  if (
    staffNames &&
    !intents.includes("transfer") &&
    !intents.includes("message") &&
    new RegExp(`\\b(?:speak|talk) (?:to|with) (?:${staffNames})\\b`).test(normalized)
  ) {
    intents.unshift("transfer");
  }
  const knowledge = searchKnowledge(text, settings, now.setZone(settings.business.timeZone));

  const affirm = AFFIRM.test(normalized) || AFFIRM_ANYWHERE.test(normalized);
  const deny = !affirm && DENY.test(normalized);
  const abort = ABORT.test(normalized) && !/\bcancel that appointment\b/.test(normalized);

  // "What's your cancellation policy?" is a question, not a cancellation.
  const isPolicyQuestion = /\bpolicy\b/.test(normalized) || (/\bcancellation\b/.test(normalized) && QUESTION_CUE.test(normalized));
  let filtered = isPolicyQuestion ? intents.filter((i) => i !== "cancel") : intents;
  // "Are you open on Saturday?" mentions availability words but asks for hours.
  if (filtered.includes("book") && knowledge[0]?.id === "hours" && /\b(open|close|hours)\b/.test(normalized)) {
    filtered = filtered.filter((i) => i !== "book");
  }
  const strongKnowledge = (knowledge[0]?.score ?? 0) >= 2 && (QUESTION_CUE.test(normalized) || normalized.split(" ").length <= 6);
  if (strongKnowledge && !filtered.some((i) => ["transfer", "cancel", "reschedule", "message"].includes(i))) {
    if (!filtered.includes("book") || /\b(how much|price|cost|policy|parking|park)\b/.test(normalized)) {
      filtered = ["faq", ...filtered.filter((i) => i !== "faq")];
    }
  }

  const service = matchService(text, settings);
  const when = parseDateTime(text, now.setZone(settings.business.timeZone), { expectTime: expecting === "time" || expecting === "slot" });
  const onlySmallTalk = filtered.every((i) => i === "greeting" || i === "thanks");
  if (onlySmallTalk && service && (hasDateOrTime(when) || /\b(i'd like|i would like|i want|i need|can i get|could i get|looking for|interested in|hoping)\b/.test(normalized))) {
    filtered = ["book", ...filtered];
  }

  return {
    text,
    normalized,
    intent: filtered[0] ?? (affirm || deny ? "unknown" : knowledge[0] && knowledge[0].score >= 2 ? "faq" : "unknown"),
    intents: filtered,
    affirm,
    deny,
    abort,
    service,
    staff: matchStaff(text, settings),
    when,
    name: extractName(text, expecting === "name"),
    phone: extractPhone(text, expecting === "phone"),
    ordinal: expecting === "slot" || expecting === "choice" ? extractOrdinal(text) : undefined,
    code: extractConfirmationCode(text),
    knowledge,
  };
}
