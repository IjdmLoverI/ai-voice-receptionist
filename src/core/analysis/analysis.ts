import type { CallOutcome, CallRecord, Sentiment, ToolEvent } from "../domain/types";

const POSITIVE = ["thank", "thanks", "great", "perfect", "awesome", "lovely", "appreciate", "wonderful", "helpful", "amazing", "excellent", "nice", "brilliant", "fantastic"];
const NEGATIVE = [
  "frustrat",
  "annoy",
  "ridiculous",
  "terrible",
  "awful",
  "angry",
  "upset",
  "waste",
  "rude",
  "worst",
  "useless",
  "stupid",
  "hate",
  "disappoint",
  "unacceptable",
  "not happy",
  "complain",
  "again and again",
];

/** Lexicon score in [-1, 1] over the caller's words. Cheap, explainable, good enough for a call log badge. */
export function scoreSentiment(callerTexts: string[]): { score: number; label: Sentiment } {
  let pos = 0;
  let neg = 0;
  for (const raw of callerTexts) {
    const text = raw.toLowerCase();
    for (const w of POSITIVE) if (text.includes(w)) pos++;
    for (const w of NEGATIVE) if (text.includes(w)) neg += 1.5;
  }
  const total = pos + neg;
  const score = total === 0 ? 0 : Math.round(((pos - neg) / total) * 100) / 100;
  const label: Sentiment = score >= 0.3 ? "positive" : score <= -0.3 ? "negative" : "neutral";
  return { score, label };
}

function succeeded(events: ToolEvent[], name: string): ToolEvent[] {
  return events.filter((e) => e.name === name && e.ok);
}

export function classifyOutcome(call: Pick<CallRecord, "events" | "control">): CallOutcome {
  const e = call.events;
  if (call.control?.action === "transfer") return "transferred";
  if (succeeded(e, "book_appointment").length) return "booked";
  if (succeeded(e, "reschedule_appointment").length) return "rescheduled";
  if (succeeded(e, "cancel_appointment").length) return "cancelled";
  if (succeeded(e, "take_message").length) return "message";
  if (succeeded(e, "get_business_info").length || succeeded(e, "check_availability").length) return "answered";
  return "no-action";
}

function out(event: ToolEvent): Record<string, unknown> {
  return (event.output ?? {}) as Record<string, unknown>;
}

function appt(event: ToolEvent): { service?: string; staff?: string; label?: string; customer_name?: string } {
  return (out(event).appointment ?? {}) as Record<string, string>;
}

/** One or two sentences built from what the tools actually did, so the summary never invents facts. */
export function summarizeCall(call: Pick<CallRecord, "events" | "control" | "turns">): string {
  const parts: string[] = [];
  for (const e of call.events.filter((x) => x.ok)) {
    const a = appt(e);
    if (e.name === "book_appointment") parts.push(`Booked a ${a.service?.toLowerCase()} with ${a.staff} on ${a.label} for ${a.customer_name}; SMS confirmation sent.`);
    if (e.name === "reschedule_appointment") parts.push(`Moved ${a.customer_name}'s ${a.service?.toLowerCase()} to ${a.label}.`);
    if (e.name === "cancel_appointment") {
      parts.push(`Cancelled ${a.customer_name}'s ${a.service?.toLowerCase()} on ${a.label}${out(e).late_cancellation ? " (late cancellation)" : ""}.`);
    }
    if (e.name === "take_message") parts.push(`Took a message for ${String(out(e).for_whom)}.`);
  }
  const questions = call.events
    .filter((x) => x.name === "get_business_info")
    .filter((x) => x.ok)
    .map((x) => String(((out(x).answers as { topic?: string }[] | undefined) ?? [])[0]?.topic ?? ""))
    .filter(Boolean);
  if (questions.length) parts.push(`Answered questions about ${[...new Set(questions)].slice(0, 3).join(", ")}.`);
  if (call.control?.action === "transfer") parts.push(`Transferred to the front desk (${call.control.reason}).`);
  if (!parts.length) {
    const checked = call.events.some((x) => x.name === "check_availability");
    if (checked) parts.push("Checked availability; the caller did not book.");
    else if (call.turns.filter((t) => t.role === "caller").length === 0) parts.push("Caller hung up during the greeting.");
    else parts.push("Short call with no booking or message.");
  }
  return parts.join(" ");
}
