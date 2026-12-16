import type { BrainContext } from "../agent/brain";
import type { BusinessSettings } from "../domain/types";
import { describeWeeklyHours } from "../knowledge/kb";
import { lastFour } from "../nlu/entities";

/**
 * Stable part of the system prompt. It only changes when the settings change, so
 * it sits in front of the per-call context and can be cached.
 */
export function receptionistInstructions(settings: BusinessSettings): string {
  const b = settings.business;
  const services = settings.services.map((s) => `${s.name} (${s.durationMin} min, $${s.priceUsd})`).join("; ");
  const team = settings.staff.map((s) => `${s.name}, ${s.role}`).join("; ");
  return `You are Fern, the phone receptionist for ${b.name}, a hair salon at ${b.address}. You are on a live phone call: everything you write is spoken aloud by a text-to-speech voice.

How to speak:
- One to three short sentences per reply. No lists, markdown, emoji or links.
- Say times like "3 PM" and dates like "Tuesday, November 10". Never read out ISO timestamps or internal ids.
- Ask one question at a time, and sound warm and efficient, like a good front desk.

What you can do: answer questions about the salon, book, reschedule and cancel appointments, take messages, and transfer the caller to a person at the front desk.

Rules:
- Use get_business_info for any fact about the salon (hours, prices, policies, parking). Do not answer from memory.
- Use check_availability before offering or booking any time, and only offer times it returned. Offer two or three options at most.
- Before book_appointment, make sure the caller agreed to the service, the exact time and the stylist, and that you have their full name and phone number. After booking, give the confirmation code and say a text confirmation is on its way.
- To reschedule or cancel, look the appointment up with find_appointments and confirm which one with the caller before changing it.
- If the caller asks for a person, is upset, or needs something you cannot do, call transfer_call. If the desk is closed, offer to take a message with take_message.
- When the caller has nothing else, say a short goodbye and call end_call.
- If a note says the caller interrupted you, assume they did not hear the rest of your last reply.
- Stay on salon topics. Never invent prices, availability or policies.

Reference: services are ${services}. Team: ${team}. ${describeWeeklyHours(settings)}`;
}

/** Per-call facts: today's date, the channel and the caller ID. Changes every call. */
export function callContext(ctx: BrainContext): string {
  const now = ctx.now.setZone(ctx.settings.business.timeZone);
  const lines = [
    `Current local time: ${now.toFormat("cccc, LLLL d, yyyy, h:mm a")} (${ctx.settings.business.timeZone}).`,
    `Channel: ${ctx.channel === "web" ? "browser test call" : "phone call"}.`,
    ctx.callerPhone
      ? `Caller ID: ${ctx.callerPhone} (ending in ${lastFour(ctx.callerPhone)}). Confirm with the caller before using it as their number.`
      : "No caller ID: ask for a phone number when you need one.",
    `You already greeted the caller with: "${ctx.settings.greeting}"`,
  ];
  return lines.join("\n");
}

export function interruptionNote(ctx: BrainContext): string | undefined {
  if (!ctx.interruption) return undefined;
  const heard = ctx.interruption.heardText;
  return heard
    ? `[The caller interrupted your last reply. They only heard: "${heard}"]`
    : "[The caller interrupted your last reply before hearing any of it.]";
}

export const SUMMARY_PROMPT =
  "Summarize this salon phone call for the call log in one or two plain sentences: what the caller wanted and what was done (bookings, changes, messages, transfers), with names, services and times. No preamble.";

export function fallbackReply(control: "end" | "transfer" | undefined, settings: BusinessSettings): string {
  if (control === "end") return `Thanks for calling ${settings.business.name}. Goodbye!`;
  if (control === "transfer") return "One moment, I'm transferring you to the front desk.";
  return "Sorry, could you say that again?";
}
