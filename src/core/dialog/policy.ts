import { DateTime } from "luxon";
import type { Brain, BrainContext, BrainReply } from "../agent/brain";
import { scoreSentiment } from "../analysis/analysis";
import { hasDateOrTime } from "../nlu/datetime";
import { lastFour, matchService } from "../nlu/entities";
import { understand, type Expectation, type Understanding } from "../nlu/intents";
import { findService, findStaff } from "../scheduling/engine";
import { formatHhmm, minutesOfDay } from "../scheduling/time";
import type { AppointmentView, SlotView, ToolOutput } from "../tools/handlers";
import { article, describeAppointment, describeOptions, firstName, joinOr, serviceList } from "./phrases";

type Flow = "none" | "book" | "reschedule" | "cancel" | "message";
type Pending = "slot" | "phone" | "cancel" | "rebook" | "message_offer" | "transfer_offer";

interface Draft {
  serviceId?: string;
  serviceOptions?: string[];
  staffId?: string;
  date?: string;
  time?: number;
  whenText?: string;
  offered?: SlotView[];
  chosen?: SlotView;
  confirmed?: boolean;
  excludeAppointmentId?: string;
}

export interface DemoState {
  flow: Flow;
  expecting?: Expectation;
  pending?: Pending;
  draft: Draft;
  lookup: { appointments?: AppointmentView[]; target?: AppointmentView; askedPhone?: boolean };
  message: { forWhom?: string; body?: string };
  known: { name?: string; phone?: string; phoneConfirmed?: boolean };
  misses: number;
}

export function initialDemoState(): DemoState {
  return { flow: "none", draft: {}, lookup: {}, message: {}, known: {}, misses: 0 };
}

function asState(raw: unknown): DemoState {
  const s = (raw ?? {}) as Partial<DemoState>;
  return { ...initialDemoState(), ...s, draft: s.draft ?? {}, lookup: s.lookup ?? {}, message: s.message ?? {}, known: s.known ?? {} };
}

function resetFlow(state: DemoState): void {
  state.flow = "none";
  state.pending = undefined;
  state.expecting = undefined;
  state.draft = {};
  state.lookup = {};
  state.message = {};
}

function anythingElse(state: DemoState, lead: string): string {
  resetFlow(state);
  state.expecting = "anything_else";
  return `${lead} Is there anything else I can help with?`;
}

const DATA_EXPECTATIONS: Expectation[] = ["name", "phone", "message"];

/**
 * Deterministic receptionist for demo mode. It drives the same tools as the LLM
 * brain, so bookings, SMS and the tool timeline look identical with or without keys.
 */
export class DemoBrain implements Brain {
  readonly kind = "demo" as const;

  async greet(ctx: BrainContext): Promise<BrainReply> {
    const state = initialDemoState();
    if (ctx.callerPhone) state.known.phone = ctx.callerPhone;
    return { text: ctx.settings.greeting, state, understandMs: 0 };
  }

  async respond(ctx: BrainContext, raw: unknown, callerText: string): Promise<BrainReply> {
    const started = performance.now();
    const state = asState(raw);
    const nlu = understand(callerText, ctx.settings, ctx.now, state.expecting);
    const nluMs = performance.now() - started;
    const text = await this.route(ctx, state, nlu);
    return { text, state, understandMs: Math.round(nluMs * 10) / 10 };
  }

  private async route(ctx: BrainContext, state: DemoState, nlu: Understanding): Promise<string> {
    if (nlu.name && !DATA_EXPECTATIONS.includes(state.expecting ?? "anything_else")) state.known.name ??= nlu.name;

    if (state.expecting === "confirm" && state.pending) {
      const answer = await this.handlePending(ctx, state, nlu);
      if (answer) return answer;
    }

    if (nlu.abort && state.flow !== "none") return anythingElse(state, "No problem, I've dropped that.");
    if (nlu.intent === "transfer") return this.transfer(ctx, state, nlu);

    const takingData = DATA_EXPECTATIONS.includes(state.expecting ?? "anything_else");
    const flowIntent = (["book", "reschedule", "cancel", "message"] as const).find((i) => i === nlu.intent);
    if (flowIntent && flowIntent !== state.flow && !takingData) {
      return this.startFlow(ctx, state, flowIntent, nlu);
    }

    if (nlu.intent === "faq" && !takingData && !(state.flow === "book" && this.bookingProgress(state, nlu))) {
      return this.answerFaq(ctx, state, nlu);
    }

    if (state.flow === "none" || state.expecting === "anything_else") {
      if (nlu.intent === "goodbye" || (nlu.intent === "thanks" && state.expecting === "anything_else") || (state.expecting === "anything_else" && nlu.deny)) {
        return this.goodbye(ctx, state);
      }
      if (state.expecting === "anything_else" && nlu.affirm && nlu.intent === "unknown") {
        state.expecting = undefined;
        return "Sure, what else can I help with?";
      }
      if (nlu.intent === "thanks") {
        state.expecting = "anything_else";
        return "You're welcome! Is there anything else I can help with?";
      }
      if (nlu.intent === "greeting") return "Hi there! How can I help you today?";
      if (nlu.service || hasDateOrTime(nlu.when)) return this.startFlow(ctx, state, "book", nlu);
      return this.miss(state);
    }

    switch (state.flow) {
      case "book":
        return this.continueBooking(ctx, state, nlu);
      case "reschedule":
      case "cancel":
        return this.continueLookup(ctx, state, nlu);
      case "message":
        return this.continueMessage(ctx, state, nlu);
    }
  }

  /** True when a FAQ-looking utterance also moves the booking on ("is 3 PM free?"), so it is not a side question. */
  private bookingProgress(state: DemoState, nlu: Understanding): boolean {
    const newService = nlu.service && "serviceId" in nlu.service && nlu.service.serviceId !== state.draft.serviceId;
    return Boolean(newService || hasDateOrTime(nlu.when) || nlu.ordinal !== undefined || nlu.affirm);
  }

  private miss(state: DemoState): string {
    state.misses += 1;
    if (state.misses >= 2) {
      state.pending = "transfer_offer";
      state.expecting = "confirm";
      return "Sorry, I'm still not getting it. Would you like me to connect you with someone at the front desk?";
    }
    return "Sorry, I didn't quite catch that. I can book, move or cancel an appointment, answer questions about the salon, or take a message.";
  }

  private async goodbye(ctx: BrainContext, state: DemoState): Promise<string> {
    resetFlow(state);
    await ctx.callTool("end_call", { reason: "caller said goodbye" });
    return `Thanks for calling ${ctx.settings.business.name}. Have a lovely day!`;
  }

  private async transfer(ctx: BrainContext, state: DemoState, nlu: Understanding): Promise<string> {
    const upset = scoreSentiment([nlu.text]).label === "negative";
    const out = await ctx.callTool("transfer_call", { reason: upset ? "upset caller asked for a person" : "caller asked for a person" });
    if (out.ok) {
      resetFlow(state);
      return "Of course. I'm transferring you to the front desk now. One moment, please.";
    }
    resetFlow(state);
    state.pending = "message_offer";
    state.expecting = "confirm";
    return "The front desk is closed right now, but I can take a message and someone will call you back. Would you like that?";
  }

  private async answerFaq(ctx: BrainContext, state: DemoState, nlu: Understanding): Promise<string> {
    const out = await ctx.callTool("get_business_info", { topic: nlu.text });
    const answers = (out.answers as { answer: string }[] | undefined) ?? [];
    const answer = answers[0]?.answer ?? "I don't have that on file, but I can take a message for the team.";
    state.misses = 0;
    const reprompt = this.reprompt(ctx, state);
    if (reprompt) return `${answer} ${reprompt}`;
    state.expecting = "anything_else";
    return `${answer} Is there anything else I can help with?`;
  }

  /** Re-asks the open question after a side question, so the caller does not lose their place. */
  private reprompt(ctx: BrainContext, state: DemoState): string | undefined {
    if (state.flow === "none") return undefined;
    switch (state.expecting) {
      case "service":
        return "Now, which service would you like?";
      case "date":
        return "Now, what day works for you?";
      case "slot":
        return state.draft.offered?.length ? `Would ${joinOr(state.draft.offered.map((s) => s.label))} work for you?` : undefined;
      case "name":
        return "Now, could I get your name for the booking?";
      case "phone":
        return "And what's the best phone number for you?";
      case "confirm":
        return "So, shall I go ahead?";
      default:
        return undefined;
    }
  }

  private async startFlow(ctx: BrainContext, state: DemoState, flow: Exclude<Flow, "none">, nlu: Understanding): Promise<string> {
    resetFlow(state);
    state.flow = flow;
    state.misses = 0;
    if (flow === "book") return this.continueBooking(ctx, state, nlu);
    if (flow === "message") {
      if (nlu.staff && "staffId" in nlu.staff) state.message.forWhom = findStaff(ctx.settings, nlu.staff.staffId)?.name;
      return this.continueMessage(ctx, state, nlu, true);
    }
    return this.continueLookup(ctx, state, nlu);
  }

  private async handlePending(ctx: BrainContext, state: DemoState, nlu: Understanding): Promise<string | undefined> {
    const pending = state.pending;
    const yes = nlu.affirm && !nlu.deny;
    const no = nlu.deny;
    if (!yes && !no) {
      // A new time while confirming a slot means "not that one, this one".
      if (pending === "slot" && (hasDateOrTime(nlu.when) || nlu.service || nlu.staff)) {
        state.pending = undefined;
        state.draft.chosen = undefined;
        return undefined;
      }
      if (pending === "phone" && nlu.phone) {
        state.pending = undefined;
        state.known.phone = nlu.phone;
        state.known.phoneConfirmed = true;
        return this.continueBooking(ctx, state, { ...nlu, phone: undefined });
      }
      return undefined;
    }
    state.pending = undefined;
    state.expecting = undefined;
    switch (pending) {
      case "slot":
        if (yes) {
          state.draft.confirmed = true;
          return state.flow === "reschedule" ? this.finishReschedule(ctx, state) : this.continueBooking(ctx, state, { ...nlu, affirm: false });
        }
        state.draft.chosen = undefined;
        state.expecting = "date";
        return "No problem. What day or time would work better?";
      case "phone":
        if (yes) {
          state.known.phoneConfirmed = true;
          return this.continueBooking(ctx, state, { ...nlu, affirm: false });
        }
        state.known.phone = undefined;
        state.expecting = "phone";
        return "Okay, what's the best number to text the confirmation to?";
      case "cancel":
        if (yes) return this.finishCancel(ctx, state);
        return anythingElse(state, "Okay, I'll leave it as it is.");
      case "rebook":
        if (yes) {
          const serviceId = state.draft.serviceId;
          resetFlow(state);
          state.flow = "book";
          state.draft.serviceId = serviceId;
          state.expecting = "date";
          return "Great. What day would you like to come in instead?";
        }
        return anythingElse(state, "No problem.");
      case "message_offer":
        if (yes) {
          resetFlow(state);
          state.flow = "message";
          return this.continueMessage(ctx, state, { ...nlu, affirm: false }, true);
        }
        return anythingElse(state, "Okay.");
      case "transfer_offer":
        if (yes) return this.transfer(ctx, state, { ...nlu, text: "" });
        state.misses = 0;
        return "Okay, let's try again. What can I help you with?";
      default:
        return undefined;
    }
  }

  private mergeBooking(ctx: BrainContext, state: DemoState, nlu: Understanding): void {
    const d = state.draft;
    const settings = ctx.settings;
    if (nlu.service) {
      if ("serviceId" in nlu.service) {
        if (nlu.service.serviceId !== d.serviceId) {
          d.offered = undefined;
          d.chosen = undefined;
        }
        d.serviceId = nlu.service.serviceId;
        d.serviceOptions = undefined;
      } else if (!d.serviceId || state.expecting === "service") {
        d.serviceOptions = nlu.service.ambiguous;
      }
    } else if (state.expecting === "service" && d.serviceOptions && nlu.ordinal !== undefined) {
      const pick = nlu.ordinal === -1 ? d.serviceOptions[d.serviceOptions.length - 1] : d.serviceOptions[nlu.ordinal - 1];
      if (pick) {
        d.serviceId = pick;
        d.serviceOptions = undefined;
      }
    } else if (state.expecting === "service" && d.serviceOptions) {
      const hit = d.serviceOptions.find((id) => {
        const s = findService(settings, id);
        return s && nlu.normalized.split(" ").some((w) => w.length > 3 && s.name.toLowerCase().includes(w));
      });
      if (hit) {
        d.serviceId = hit;
        d.serviceOptions = undefined;
      }
    }

    if (nlu.staff) {
      d.staffId = "staffId" in nlu.staff ? nlu.staff.staffId : undefined;
      d.chosen = undefined;
    }

    const w = nlu.when;
    if (state.expecting === "slot" && d.offered?.length && !d.chosen) {
      const picked = this.pickOffered(ctx, d.offered, nlu);
      if (picked) {
        d.chosen = picked;
        return;
      }
    }
    if (w.date || w.dateRange) {
      d.date = w.date;
      d.whenText = w.dateRange || w.partOfDay || w.earliestMin !== undefined || w.latestMin !== undefined ? nlu.text : undefined;
      // Keep "at 3" when only the day changes; a part of day replaces it.
      if (w.partOfDay || w.earliestMin !== undefined || w.latestMin !== undefined) d.time = undefined;
      d.offered = undefined;
      d.chosen = undefined;
    } else if (w.partOfDay || w.earliestMin !== undefined || w.latestMin !== undefined || w.firstAvailable) {
      d.whenText = nlu.text;
      d.time = undefined;
      d.offered = undefined;
      d.chosen = undefined;
    }
    if (w.time !== undefined) {
      d.time = w.time;
      d.offered = undefined;
      d.chosen = undefined;
    }
  }

  private pickOffered(ctx: BrainContext, offered: SlotView[], nlu: Understanding): SlotView | undefined {
    const zone = ctx.settings.business.timeZone;
    if (nlu.ordinal !== undefined) return nlu.ordinal === -1 ? offered[offered.length - 1] : offered[nlu.ordinal - 1];
    if (nlu.when.time !== undefined) {
      const byTime = offered.filter((s) => minutesOfDay(DateTime.fromISO(s.start).setZone(zone)) === nlu.when.time);
      const byDay = nlu.when.date ? byTime.filter((s) => DateTime.fromISO(s.start).setZone(zone).toISODate() === nlu.when.date) : byTime;
      if (byDay.length >= 1) return byDay[0];
    }
    if (nlu.when.date && !nlu.when.time) {
      const sameDay = offered.filter((s) => DateTime.fromISO(s.start).setZone(zone).toISODate() === nlu.when.date);
      if (sameDay.length === 1) return sameDay[0];
    }
    if (nlu.affirm && offered.length === 1) return offered[0];
    return undefined;
  }

  private async continueBooking(ctx: BrainContext, state: DemoState, nlu: Understanding): Promise<string> {
    const settings = ctx.settings;
    const d = state.draft;
    this.mergeBooking(ctx, state, nlu);
    if (nlu.phone) {
      state.known.phone = nlu.phone;
      state.known.phoneConfirmed = true;
    }
    if (state.expecting === "name" && nlu.name) state.known.name = nlu.name;
    if (state.expecting === "phone" && !nlu.phone) {
      state.misses += 1;
      return "Sorry, I didn't get the full number. Could you say all ten digits, area code first?";
    }

    if (!d.serviceId) {
      state.expecting = "service";
      if (d.serviceOptions?.length) {
        const names = d.serviceOptions.map((id) => {
          const s = findService(settings, id)!;
          return `${article(s.name.toLowerCase())} (${s.durationMin} minutes)`;
        });
        return `Happy to help. Would that be ${joinOr(names)}?`;
      }
      return `Sure! Which service would you like? We do ${serviceList(settings)}.`;
    }
    const service = findService(settings, d.serviceId)!;

    let note = "";
    if (d.staffId) {
      const staff = findStaff(settings, d.staffId);
      if (staff && !staff.serviceIds.includes(service.id)) {
        const who = settings.staff.filter((s) => s.serviceIds.includes(service.id)).map((s) => s.name);
        d.staffId = undefined;
        note = `${staff.name} doesn't do ${service.name.toLowerCase()}, but ${joinOr(who)} can, so I'll look for whoever is free. `;
      }
    }

    if (!d.chosen) {
      if (!d.date && !d.whenText) {
        state.expecting = "date";
        return `${note}${service.name}, great choice. What day works best for you${d.time !== undefined ? " at that time" : ""}?`;
      }
      const out = await ctx.callTool("check_availability", {
        service: service.id,
        ...(d.date ? { date: d.date } : {}),
        ...(d.date && d.time !== undefined ? { time: formatHhmm(d.time) } : {}),
        ...(d.whenText ? { when: d.whenText } : {}),
        ...(d.staffId ? { staff: d.staffId } : {}),
        ...(d.excludeAppointmentId ? { exclude_appointment_id: d.excludeAppointmentId } : {}),
      });
      return note + this.presentAvailability(ctx, state, out);
    }

    if (!d.confirmed) {
      state.pending = "slot";
      state.expecting = "confirm";
      const verb = state.flow === "reschedule" ? "move it to" : `book ${article(service.name.toLowerCase())} with ${d.chosen.staff} on`;
      return `Great choice. Just to confirm: shall I ${verb} ${d.chosen.label}?`;
    }

    if (state.flow === "reschedule") return this.finishReschedule(ctx, state);

    if (!state.known.name) {
      state.expecting = "name";
      return "Perfect. Can I get your first and last name for the booking?";
    }
    if (!state.known.phone) {
      state.expecting = "phone";
      return `Thanks, ${firstName(state.known.name)}. What's the best phone number to text your confirmation to?`;
    }
    if (ctx.callerPhone && state.known.phone === ctx.callerPhone && !state.known.phoneConfirmed) {
      state.pending = "phone";
      state.expecting = "confirm";
      return `Thanks, ${firstName(state.known.name)}. Should I text the confirmation to the number you're calling from, ending in ${lastFour(ctx.callerPhone)}?`;
    }
    return this.finishBooking(ctx, state);
  }

  private presentAvailability(ctx: BrainContext, state: DemoState, out: ToolOutput): string {
    const d = state.draft;
    const slots = (out.slots as SlotView[] | undefined) ?? [];
    const requested = out.requested as { label: string; available: boolean; reason?: string } | undefined;
    const withStaff = Boolean(d.staffId) || new Set(slots.map((s) => s.staff)).size > 1;
    if (requested?.available && slots[0]) {
      d.chosen = slots[0];
      d.offered = slots;
      return this.continueBookingConfirm(ctx, state);
    }
    d.offered = slots;
    if (!slots.length) {
      state.expecting = "date";
      d.date = undefined;
      d.time = undefined;
      d.whenText = undefined;
      return "I'm sorry, I couldn't find any openings around then. Is there another day that works?";
    }
    state.expecting = "slot";
    const options = describeOptions(slots, ctx.settings, withStaff);
    if (requested && !requested.available) {
      const why = requested.reason && !/already taken/.test(requested.reason) ? ` ${requested.reason}` : "";
      const lead = why ? `Sorry, I can't do ${requested.label}.${why}` : `Sorry, ${requested.label} is already taken.`;
      return `${lead} ${options}. Would one of those work?`;
    }
    const note = out.note ? `${String(out.note)} ` : "";
    return `${note}${options}. Which would you like?`;
  }

  private continueBookingConfirm(ctx: BrainContext, state: DemoState): string {
    const d = state.draft;
    const service = findService(ctx.settings, d.serviceId!)!;
    state.pending = "slot";
    state.expecting = "confirm";
    if (state.flow === "reschedule") return `Good news, that's open. Shall I move your appointment to ${d.chosen!.label} with ${d.chosen!.staff}?`;
    return `Good news, I can do ${article(service.name.toLowerCase())} with ${d.chosen!.staff} on ${d.chosen!.label}. Shall I book that?`;
  }

  private async finishBooking(ctx: BrainContext, state: DemoState): Promise<string> {
    const d = state.draft;
    const out = await ctx.callTool("book_appointment", {
      service: d.serviceId!,
      start: d.chosen!.start,
      staff: d.chosen!.staff_id,
      customer_name: state.known.name!,
      customer_phone: state.known.phone!,
    });
    if (out.ok) {
      const a = out.appointment as AppointmentView;
      return anythingElse(
        state,
        `You're all set, ${firstName(a.customer_name)}! That's ${describeAppointment(a)}. Your confirmation code is ${a.code}, and I've texted it to the number ending in ${a.phone_last4}.`,
      );
    }
    return this.bookingFailed(ctx, state, out);
  }

  private bookingFailed(ctx: BrainContext, state: DemoState, out: ToolOutput): string {
    const d = state.draft;
    d.chosen = undefined;
    d.confirmed = false;
    if (out.error === "customer_already_booked") {
      const a = out.appointment as AppointmentView;
      state.expecting = "date";
      return `It looks like you already have ${article(describeAppointment(a))} at that time. Would you like a different time?`;
    }
    const alternatives = (out.alternatives as SlotView[] | undefined) ?? [];
    if (alternatives.length) {
      d.offered = alternatives;
      state.expecting = "slot";
      return `Oh, I'm sorry, that time was just taken. ${describeOptions(alternatives, ctx.settings, true)}. Would one of those work?`;
    }
    state.expecting = "date";
    return "I'm sorry, that time is no longer available. What other day would work?";
  }

  private async continueLookup(ctx: BrainContext, state: DemoState, nlu: Understanding): Promise<string> {
    const lookup = state.lookup;
    if (lookup.target) {
      if (state.flow === "cancel") {
        state.pending = "cancel";
        state.expecting = "confirm";
        return `Just to confirm, you'd like to cancel your ${describeAppointment(lookup.target)}?`;
      }
      return this.continueBooking(ctx, state, nlu);
    }

    if (lookup.appointments && lookup.appointments.length > 1) {
      const pick = this.pickAppointment(ctx, lookup.appointments, nlu);
      if (pick) return this.selectTarget(ctx, state, pick, nlu);
      state.expecting = "choice";
      return `Which one: ${joinOr(lookup.appointments.map((a) => `the ${describeAppointment(a)}`))}?`;
    }

    const phone = nlu.phone ?? (lookup.askedPhone ? undefined : state.known.phone);
    if (!phone && !nlu.code) {
      if (state.misses >= 2) {
        resetFlow(state);
        state.pending = "message_offer";
        state.expecting = "confirm";
        return "I'm having trouble finding that booking. Would you like to leave a message so the team can sort it out and call you back?";
      }
      if (lookup.askedPhone && state.expecting === "phone") {
        state.misses += 1;
        return "Sorry, I didn't get that. Could you say the phone number on the booking, area code first?";
      }
      lookup.askedPhone = true;
      state.expecting = "phone";
      const verb = state.flow === "cancel" ? "cancel" : "move";
      return `I can help you ${verb} it. What's the phone number the appointment is under?`;
    }
    const out = await ctx.callTool("find_appointments", nlu.code ? { code: nlu.code } : { phone });
    const found = (out.appointments as AppointmentView[] | undefined) ?? [];
    if (!found.length) {
      lookup.askedPhone = true;
      state.misses += 1;
      state.expecting = "phone";
      return "I couldn't find an upcoming appointment under that number. Could you double-check it for me? Or say 'leave a message' and the team will call you back.";
    }
    if (phone) state.known.phone = phone;
    if (found.length === 1) return this.selectTarget(ctx, state, found[0]!, nlu);
    lookup.appointments = found;
    state.expecting = "choice";
    return `I see ${found.length} upcoming appointments: ${joinOr(found.map((a) => `the ${describeAppointment(a)}`))}. Which one is it?`;
  }

  private pickAppointment(ctx: BrainContext, list: AppointmentView[], nlu: Understanding): AppointmentView | undefined {
    if (nlu.ordinal !== undefined) return nlu.ordinal === -1 ? list[list.length - 1] : list[nlu.ordinal - 1];
    const zone = ctx.settings.business.timeZone;
    if (nlu.when.date) return list.find((a) => DateTime.fromISO(a.start).setZone(zone).toISODate() === nlu.when.date);
    const service = matchService(nlu.text, ctx.settings);
    if (service && "serviceId" in service) return list.find((a) => a.service_id === service.serviceId);
    return undefined;
  }

  private selectTarget(ctx: BrainContext, state: DemoState, target: AppointmentView, nlu: Understanding): Promise<string> | string {
    state.lookup.target = target;
    state.lookup.appointments = undefined;
    if (state.flow === "cancel") {
      state.pending = "cancel";
      state.expecting = "confirm";
      return `I see your ${describeAppointment(target)}. Would you like me to cancel it?`;
    }
    state.draft = { serviceId: target.service_id, staffId: target.staff_id, excludeAppointmentId: target.id };
    const hasNewTime = hasDateOrTime(nlu.when) && !nlu.phone;
    if (hasNewTime) return this.continueBooking(ctx, state, nlu);
    state.expecting = "date";
    return `I see your ${describeAppointment(target)}. When would you like to move it to?`;
  }

  private async finishReschedule(ctx: BrainContext, state: DemoState): Promise<string> {
    const target = state.lookup.target!;
    const chosen = state.draft.chosen!;
    const out = await ctx.callTool("reschedule_appointment", {
      appointment_id: target.id,
      new_start: chosen.start,
      staff: chosen.staff_id,
    });
    if (out.ok) {
      const a = out.appointment as AppointmentView;
      return anythingElse(state, `Done! Your ${describeAppointment(a)}. I've texted you the new time.`);
    }
    return this.bookingFailed(ctx, state, out);
  }

  private async finishCancel(ctx: BrainContext, state: DemoState): Promise<string> {
    const target = state.lookup.target!;
    const out = await ctx.callTool("cancel_appointment", { appointment_id: target.id, reason: "requested by caller" });
    if (!out.ok) return anythingElse(state, "Hmm, I couldn't cancel that one. It may already be cancelled.");
    const late = out.late_cancellation
      ? ` Just so you know, it's less than ${ctx.settings.booking.cancellationNoticeHours} hours away, so a late-cancellation fee may apply.`
      : "";
    const serviceId = target.service_id;
    resetFlow(state);
    state.draft.serviceId = serviceId;
    state.pending = "rebook";
    state.expecting = "confirm";
    return `Your ${describeAppointment(target)} is cancelled, and I've sent you a text to confirm.${late} Would you like to book another time instead?`;
  }

  private async continueMessage(ctx: BrainContext, state: DemoState, nlu: Understanding, fresh = false): Promise<string> {
    const m = state.message;
    if (state.expecting === "message" && !fresh) m.body = nlu.text.trim();
    if (fresh) {
      const body = nlu.text.match(/\b(?:tell|let) (?:\w+ )?(?:know )?(?:that )?(.{8,})$/i)?.[1];
      if (body && !/\bmessage\b/i.test(body)) m.body = body.trim();
    }
    if (state.expecting === "name" && nlu.name) state.known.name = nlu.name;
    if (nlu.phone) {
      state.known.phone = nlu.phone;
      state.known.phoneConfirmed = true;
    }
    if (state.expecting === "phone" && !nlu.phone) return "Sorry, I didn't get the full number. Could you say it again, area code first?";

    if (!m.body) {
      state.expecting = "message";
      return `Sure, I can take a message${m.forWhom ? ` for ${m.forWhom}` : ""}. What would you like it to say?`;
    }
    if (!state.known.name) {
      state.expecting = "name";
      return "Got it. And who's calling, please?";
    }
    if (!state.known.phone) {
      state.expecting = "phone";
      return `Thanks, ${firstName(state.known.name)}. What's the best number to call you back on?`;
    }
    const out = await ctx.callTool("take_message", {
      caller_name: state.known.name,
      caller_phone: state.known.phone,
      message: m.body,
      ...(m.forWhom ? { for_whom: m.forWhom } : {}),
      urgent: /\burgent|asap|emergency\b/i.test(m.body),
    });
    if (!out.ok) {
      state.expecting = "phone";
      return "Sorry, that number doesn't look complete. Could you say it again?";
    }
    return anythingElse(state, `Thanks, I've passed that on to ${String(out.for_whom)}. Someone will call you back at the number ending in ${lastFour(state.known.phone)}.`);
  }
}
