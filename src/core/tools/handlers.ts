import { randomInt, randomUUID } from "node:crypto";
import { DateTime } from "luxon";
import type { CalendarSync } from "../adapters/calendar";
import type { SmsSender } from "../adapters/sms";
import type {
  Appointment,
  BusinessSettings,
  CallControl,
  CallerMessage,
  Db,
  SmsKind,
  SmsMessage,
} from "../domain/types";
import { searchKnowledge } from "../knowledge/kb";
import { parseDateTime, partOfDayBounds } from "../nlu/datetime";
import { formatPhone, lastFour, matchStaff, normalizePhone, resolveServiceId, resolveStaffId } from "../nlu/entities";
import {
  describeProblem,
  evaluateSlot,
  findService,
  findSlots,
  findStaff,
  openingWindows,
  spreadSlots,
  suggestAlternatives,
  type ScheduleContext,
  type Slot,
} from "../scheduling/engine";
import { isoInstant, isoWithOffset, localDate, parseHhmm, speakDateTime, wallTime } from "../scheduling/time";
import type { Store } from "../store/store";
import { TOOL_INPUTS, isToolName, type ToolInput, type ToolName } from "./specs";

export interface ToolDeps {
  store: Store;
  sms: SmsSender;
  calendar: CalendarSync;
  now: () => DateTime;
  onError?: (scope: string, error: unknown) => void;
}

export interface ToolContext {
  callId?: string;
  callerPhone?: string;
}

export type ToolOutput = { ok: boolean } & Record<string, unknown>;

export interface ToolOutcome {
  output: ToolOutput;
  control?: CallControl;
  appointmentId?: string;
}

export interface SlotView {
  start: string;
  label: string;
  staff: string;
  staff_id: string;
}

export interface AppointmentView {
  id: string;
  code: string;
  service: string;
  service_id: string;
  staff: string;
  staff_id: string;
  start: string;
  label: string;
  customer_name: string;
  phone_last4: string;
}

function fail(error: string, message: string, extra: Record<string, unknown> = {}): ToolOutput {
  return { ok: false, error, message, ...extra };
}

function slotView(settings: BusinessSettings, slot: Slot): SlotView {
  const zone = settings.business.timeZone;
  const staff = findStaff(settings, slot.staffId);
  return {
    start: isoWithOffset(DateTime.fromISO(slot.start).setZone(zone)),
    label: speakDateTime(slot.start, zone),
    staff: staff?.name ?? slot.staffId,
    staff_id: slot.staffId,
  };
}

export function appointmentView(settings: BusinessSettings, a: Appointment): AppointmentView {
  const zone = settings.business.timeZone;
  return {
    id: a.id,
    code: a.code,
    service: findService(settings, a.serviceId)?.name ?? a.serviceId,
    service_id: a.serviceId,
    staff: findStaff(settings, a.staffId)?.name ?? a.staffId,
    staff_id: a.staffId,
    start: isoWithOffset(DateTime.fromISO(a.start).setZone(zone)),
    label: speakDateTime(a.start, zone),
    customer_name: a.customerName,
    phone_last4: lastFour(a.customerPhone),
  };
}

/** ISO with or without an offset (no offset means business-local), or natural language as a fallback. */
export function parseStart(input: string, settings: BusinessSettings, now: DateTime): DateTime | undefined {
  const zone = settings.business.timeZone;
  const iso = DateTime.fromISO(input, { zone });
  if (iso.isValid) return iso;
  const parsed = parseDateTime(input, now.setZone(zone), { expectTime: true });
  if (parsed.date && parsed.time !== undefined) {
    const h = Math.floor(parsed.time / 60);
    const m = parsed.time % 60;
    return wallTime(parsed.date, `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`, zone);
  }
  return undefined;
}

/** The requested stylist's id, nothing for "anyone", or an error for a name that isn't on the team. */
function requestedStaff(input: string | null | undefined, settings: BusinessSettings): { staffId?: string; error?: ToolOutput } {
  if (!input) return {};
  const staffId = resolveStaffId(input, settings);
  if (staffId || matchStaff(input, settings) || /\bany\b/i.test(input)) return { staffId };
  return { error: fail("unknown_staff", "No team member by that name.", { team: settings.staff.map((s) => s.name) }) };
}

function confirmationCode(settings: BusinessSettings, existing: Appointment[]): string {
  const initials =
    settings.business.name
      .split(/\s+/)
      .filter((w) => /^[a-z]/i.test(w))
      .slice(0, 2)
      .map((w) => w[0]!.toUpperCase())
      .join("") || "AP";
  for (;;) {
    const code = `${initials}-${randomInt(100_000, 1_000_000)}`;
    if (!existing.some((a) => a.code === code)) return code;
  }
}

function shortLabel(settings: BusinessSettings, iso: string): string {
  return DateTime.fromISO(iso).setZone(settings.business.timeZone).toFormat("ccc, LLL d 'at' h:mm a");
}

function smsBody(kind: SmsKind, settings: BusinessSettings, a?: Appointment, extra?: { name?: string; forWhom?: string }): string {
  const b = settings.business;
  const phone = formatPhone(b.phone);
  if (kind === "message-receipt") {
    return `${b.name}: thanks${extra?.name ? `, ${extra.name.split(" ")[0]}` : ""}. We got your message for ${extra?.forWhom ?? "the team"} and will call you back soon.`;
  }
  const appt = a!;
  const service = findService(settings, appt.serviceId)?.name ?? "appointment";
  const staff = findStaff(settings, appt.staffId)?.name ?? "our team";
  const when = shortLabel(settings, appt.start);
  switch (kind) {
    case "confirmation":
      return `${b.name}: you're booked for a ${service} with ${staff} on ${when}. Code ${appt.code}. Call ${phone} to change it.`;
    case "reschedule":
      return `${b.name}: your ${service} is moved to ${when} with ${staff}. Code ${appt.code}.`;
    case "cancellation":
      return `${b.name}: your ${service} on ${when} is cancelled. Call ${phone} whenever you'd like to rebook.`;
  }
}

export interface Toolbox {
  run(name: string, input: unknown, ctx?: ToolContext): Promise<ToolOutcome>;
}

export function createToolbox(deps: ToolDeps): Toolbox {
  const { store, now } = deps;

  async function sendSms(
    kind: SmsKind,
    to: string,
    body: string,
    refs: { appointmentId?: string; callId?: string },
  ): Promise<{ to: string; status: SmsMessage["status"] }> {
    const result = await deps.sms.send({ to, body });
    const record: SmsMessage = {
      id: randomUUID(),
      to,
      body,
      kind,
      provider: deps.sms.provider,
      status: result.status,
      providerId: result.providerId,
      error: result.error,
      appointmentId: refs.appointmentId,
      callId: refs.callId,
      createdAt: isoInstant(now()),
    };
    await store.update((db) => {
      db.outbox.unshift(record);
    });
    return { to: formatPhone(to), status: result.status };
  }

  async function syncCalendar(settings: BusinessSettings, appointment: Appointment, action: "upsert" | "remove") {
    try {
      if (action === "remove") {
        await deps.calendar.remove(appointment);
        return;
      }
      const eventId = await deps.calendar.upsert({
        appointment,
        serviceName: findService(settings, appointment.serviceId)?.name ?? appointment.serviceId,
        staffName: findStaff(settings, appointment.staffId)?.name ?? appointment.staffId,
        timeZone: settings.business.timeZone,
      });
      if (eventId !== appointment.calendarEventId) {
        await store.update((db) => {
          const a = db.appointments.find((x) => x.id === appointment.id);
          if (a) a.calendarEventId = eventId;
        });
      }
    } catch (error) {
      // A calendar outage must not undo a booking the caller already heard confirmed.
      deps.onError?.("calendar", error);
    }
  }

  function scheduleCtx(db: Readonly<Db>): ScheduleContext {
    return { settings: db.settings, appointments: db.appointments, now: now().setZone(db.settings.business.timeZone) };
  }

  const handlers: { [N in ToolName]: (input: ToolInput<N>, ctx: ToolContext) => Promise<ToolOutcome> } = {
    async get_business_info({ topic }) {
      const settings = await store.read((db) => db.settings);
      const hits = searchKnowledge(topic, settings, now()).slice(0, 2);
      if (!hits.length) {
        return {
          output: fail("not_found", "No answer on file. Offer to take a message or transfer to the front desk.", {
            business: { name: settings.business.name, phone: formatPhone(settings.business.phone) },
          }),
        };
      }
      return { output: { ok: true, answers: hits.map((h) => ({ topic: h.title, answer: h.answer })) } };
    },

    async check_availability(input) {
      return store.read((db) => {
        const settings = db.settings;
        const zone = settings.business.timeZone;
        const ctx = scheduleCtx(db);
        const serviceId = resolveServiceId(input.service, settings);
        if (!serviceId) {
          return { output: fail("unknown_service", "Unknown service.", { services: settings.services.map((s) => s.name) }) };
        }
        const service = findService(settings, serviceId)!;
        const { staffId, error } = requestedStaff(input.staff, settings);
        if (error) return { output: error };
        const exclude = input.exclude_appointment_id ?? undefined;
        const local = ctx.now;
        const parsed = input.when ? parseDateTime(input.when, local, { expectTime: true }) : {};
        const date = input.date ?? parsed.date;
        const timeMin = input.time ? parseHhmm(input.time) : parsed.time;
        const base = {
          ok: true,
          service: { id: service.id, name: service.name, duration_min: service.durationMin, price_usd: service.priceUsd },
          time_zone: zone,
        };
        const views = (slots: Slot[]) => slots.map((s) => slotView(settings, s));

        if (date && timeMin !== undefined) {
          const hhmm = `${String(Math.floor(timeMin / 60)).padStart(2, "0")}:${String(timeMin % 60).padStart(2, "0")}`;
          const start = wallTime(date, hhmm, zone);
          const check = evaluateSlot(ctx, { serviceId, start, staffId, excludeAppointmentId: exclude });
          if (check.ok) {
            return { output: { ...base, requested: { label: speakDateTime(start, zone), available: true }, slots: views([check.slot]) } };
          }
          const alternatives = suggestAlternatives(ctx, { serviceId, staffId, requested: start, excludeAppointmentId: exclude });
          return {
            output: {
              ...base,
              requested: { label: speakDateTime(start, zone), available: false, reason: describeProblem(check.problem) },
              slots: views(alternatives),
            },
          };
        }

        const bounds = parsed.partOfDay ? partOfDayBounds(parsed.partOfDay) : {};
        const earliestMin = parsed.earliestMin ?? bounds.earliest;
        const latestMin = parsed.latestMin ?? bounds.latest;
        const today = localDate(local, zone);
        const from = date ?? parsed.dateRange?.from ?? today;
        const to = date ?? parsed.dateRange?.to ?? local.plus({ days: 14 }).toISODate()!;
        const found = findSlots(ctx, { serviceId, staffId, fromDate: from, toDate: to, earliestMin, latestMin, excludeAppointmentId: exclude });

        if (found.length) {
          // A named range ("next week") gets one option per day; otherwise the soonest plus spread-out choices.
          const picked = parsed.dateRange && !parsed.firstAvailable ? spreadSlots(found, 3, 24 * 60) : spreadSlots(found, 3);
          return { output: { ...base, slots: views(picked) } };
        }
        // Nothing that day: look at the next two weeks so the caller gets an option.
        const later = findSlots(ctx, {
          serviceId,
          staffId,
          fromDate: DateTime.fromISO(to, { zone }).plus({ days: 1 }).toISODate()!,
          toDate: DateTime.fromISO(to, { zone }).plus({ days: 14 }).toISODate()!,
          earliestMin,
          latestMin,
          excludeAppointmentId: exclude,
        });
        const closed = date && openingWindows(settings, date).length === 0;
        return {
          output: {
            ...base,
            note: closed ? `The salon is closed on ${DateTime.fromISO(date!, { zone }).toFormat("cccc, LLLL d")}.` : "No openings in the requested range.",
            slots: views(spreadSlots(later, 3, 24 * 60)),
          },
        };
      });
    },

    async find_appointments(input, ctx) {
      const phone = normalizePhone(input.phone ?? "") ?? (input.phone ? undefined : ctx.callerPhone);
      const code = input.code?.toUpperCase().replace(/\s+/g, "-");
      if (!phone && !code) return { output: fail("missing_lookup", "Ask for the phone number on the booking or the confirmation code.") };
      return store.read((db) => {
        const cutoff = now().minus({ hours: 1 }).toMillis();
        const matches = db.appointments
          .filter((a) => a.status === "booked" && Date.parse(a.start) >= cutoff)
          .filter((a) => (code ? a.code === code : a.customerPhone === phone))
          .sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
        return { output: { ok: true, appointments: matches.map((a) => appointmentView(db.settings, a)) } };
      });
    },

    async book_appointment(input, ctx) {
      const phone = normalizePhone(input.customer_phone);
      if (!phone) return { output: fail("invalid_phone", "That phone number doesn't look complete. Ask for a 10-digit number.") };
      const result = await store.update((db) => {
        const settings = db.settings;
        const serviceId = resolveServiceId(input.service, settings);
        if (!serviceId) return { error: fail("unknown_service", "Unknown service.") };
        const service = findService(settings, serviceId)!;
        const start = parseStart(input.start, settings, now());
        if (!start) return { error: fail("invalid_start", "Start time not understood. Use the start value from check_availability.") };
        const { staffId, error } = requestedStaff(input.staff, settings);
        if (error) return { error };
        const end = start.plus({ minutes: service.durationMin });
        const clash = db.appointments.find(
          (a) => a.status === "booked" && a.customerPhone === phone && Date.parse(a.start) < end.toMillis() && start.toMillis() < Date.parse(a.end),
        );
        if (clash) {
          return {
            error: fail("customer_already_booked", "This caller already has an appointment at that time.", {
              appointment: appointmentView(settings, clash),
            }),
          };
        }
        const ctxS = scheduleCtx(db);
        const check = evaluateSlot(ctxS, { serviceId, start, staffId });
        if (!check.ok) {
          const alternatives = suggestAlternatives(ctxS, { serviceId, staffId, requested: start }).map((s) => slotView(settings, s));
          return { error: fail(check.problem === "conflict" ? "slot_taken" : check.problem, describeProblem(check.problem), { alternatives }) };
        }
        const stamp = isoInstant(now());
        const appointment: Appointment = {
          id: randomUUID(),
          code: confirmationCode(settings, db.appointments),
          serviceId,
          staffId: check.slot.staffId,
          start: check.slot.start,
          end: check.slot.end,
          customerName: input.customer_name.trim(),
          customerPhone: phone,
          status: "booked",
          notes: input.notes ?? undefined,
          callId: ctx.callId,
          createdAt: stamp,
          updatedAt: stamp,
          history: [{ at: stamp, action: "booked", detail: `Booked by the AI receptionist${ctx.callId ? " during a call" : ""}.` }],
        };
        db.appointments.push(appointment);
        return { appointment, settings };
      });
      if ("error" in result) return { output: result.error! };
      const { appointment, settings } = result;
      await syncCalendar(settings, appointment, "upsert");
      const sms = await sendSms("confirmation", phone, smsBody("confirmation", settings, appointment), {
        appointmentId: appointment.id,
        callId: ctx.callId,
      });
      return { output: { ok: true, appointment: appointmentView(settings, appointment), sms }, appointmentId: appointment.id };
    },

    async reschedule_appointment(input, ctx) {
      const result = await store.update((db) => {
        const settings = db.settings;
        const appointment = db.appointments.find((a) => a.id === input.appointment_id && a.status === "booked");
        if (!appointment) return { error: fail("not_found", "No active appointment with that id. Use find_appointments.") };
        const start = parseStart(input.new_start, settings, now());
        if (!start) return { error: fail("invalid_start", "New start time not understood.") };
        const ctxS = scheduleCtx(db);
        const { staffId: newStaff, error } = requestedStaff(input.staff, settings);
        if (error) return { error };
        const tryStaff = newStaff ? [newStaff] : [appointment.staffId, undefined];
        let slot: Slot | undefined;
        let problem: Parameters<typeof describeProblem>[0] = "conflict";
        for (const staffId of tryStaff) {
          const check = evaluateSlot(ctxS, { serviceId: appointment.serviceId, start, staffId, excludeAppointmentId: appointment.id });
          if (check.ok) {
            slot = check.slot;
            break;
          }
          problem = check.problem;
        }
        if (!slot) {
          const alternatives = suggestAlternatives(ctxS, {
            serviceId: appointment.serviceId,
            requested: start,
            excludeAppointmentId: appointment.id,
          }).map((s) => slotView(settings, s));
          return { error: fail(problem === "conflict" ? "slot_taken" : problem, describeProblem(problem), { alternatives }) };
        }
        const previous = speakDateTime(appointment.start, settings.business.timeZone);
        const stamp = isoInstant(now());
        appointment.start = slot.start;
        appointment.end = slot.end;
        appointment.staffId = slot.staffId;
        appointment.updatedAt = stamp;
        appointment.history.push({ at: stamp, action: "rescheduled", detail: `Moved from ${previous}.` });
        return { appointment: structuredClone(appointment), settings, previous };
      });
      if ("error" in result) return { output: result.error! };
      const { appointment, settings, previous } = result;
      await syncCalendar(settings, appointment, "upsert");
      const sms = await sendSms("reschedule", appointment.customerPhone, smsBody("reschedule", settings, appointment), {
        appointmentId: appointment.id,
        callId: ctx.callId,
      });
      return {
        output: { ok: true, appointment: appointmentView(settings, appointment), previous_time: previous, sms },
        appointmentId: appointment.id,
      };
    },

    async cancel_appointment(input, ctx) {
      const result = await store.update((db) => {
        const settings = db.settings;
        const appointment = db.appointments.find((a) => a.id === input.appointment_id && a.status === "booked");
        if (!appointment) return { error: fail("not_found", "No active appointment with that id. Use find_appointments.") };
        const stamp = isoInstant(now());
        const hoursLeft = (Date.parse(appointment.start) - now().toMillis()) / 3_600_000;
        appointment.status = "cancelled";
        appointment.updatedAt = stamp;
        appointment.history.push({ at: stamp, action: "cancelled", detail: input.reason ? `Reason: ${input.reason}` : "Cancelled by phone." });
        return { appointment: structuredClone(appointment), settings, late: hoursLeft < settings.booking.cancellationNoticeHours };
      });
      if ("error" in result) return { output: result.error! };
      const { appointment, settings, late } = result;
      await syncCalendar(settings, appointment, "remove");
      const sms = await sendSms("cancellation", appointment.customerPhone, smsBody("cancellation", settings, appointment), {
        appointmentId: appointment.id,
        callId: ctx.callId,
      });
      const policy = settings.faq.find((f) => f.id === "cancellation-policy")?.answer;
      return {
        output: { ok: true, appointment: appointmentView(settings, appointment), late_cancellation: late, ...(late && policy ? { policy } : {}), sms },
        appointmentId: appointment.id,
      };
    },

    async take_message(input, ctx) {
      const phone = normalizePhone(input.caller_phone) ?? ctx.callerPhone;
      if (!phone) return { output: fail("invalid_phone", "Ask for a complete callback number.") };
      const settings = await store.read((db) => db.settings);
      const forWhom = input.for_whom ? (findStaff(settings, resolveStaffId(input.for_whom, settings) ?? "")?.name ?? input.for_whom) : "the front desk";
      const message: CallerMessage = {
        id: randomUUID(),
        callId: ctx.callId,
        callerName: input.caller_name.trim(),
        callerPhone: phone,
        forWhom,
        body: input.message.trim(),
        urgent: Boolean(input.urgent),
        status: "new",
        createdAt: isoInstant(now()),
      };
      await store.update((db) => {
        db.messages.unshift(message);
      });
      const sms = await sendSms("message-receipt", phone, smsBody("message-receipt", settings, undefined, { name: message.callerName, forWhom }), {
        callId: ctx.callId,
      });
      return { output: { ok: true, message_id: message.id, for_whom: forWhom, sms } };
    },

    async transfer_call({ reason }) {
      const settings = await store.read((db) => db.settings);
      const zone = settings.business.timeZone;
      const local = now().setZone(zone);
      const open = openingWindows(settings, localDate(local, zone)).some((w) => local >= w.start && local < w.end);
      if (!open) {
        return { output: fail("front_desk_closed", "The front desk is closed right now. Offer to take a message instead.") };
      }
      const transferTo = settings.business.transferNumber;
      return {
        output: { ok: true, status: "transferring", transfer_to: formatPhone(transferTo) },
        control: { action: "transfer", reason, transferTo },
      };
    },

    async end_call({ reason }) {
      return { output: { ok: true, status: "ending" }, control: { action: "end", reason: reason ?? "conversation finished" } };
    },
  };

  return {
    async run(name, input, ctx = {}) {
      if (!isToolName(name)) return { output: fail("unknown_tool", `No tool named ${name}.`) };
      const parsed = TOOL_INPUTS[name].safeParse(input ?? {});
      if (!parsed.success) {
        return { output: fail("invalid_input", parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")) };
      }
      try {
        // The generic map keeps each handler typed; TypeScript cannot correlate name and input here.
        const handler = handlers[name] as (input: unknown, ctx: ToolContext) => Promise<ToolOutcome>;
        return await handler(parsed.data, ctx);
      } catch (error) {
        deps.onError?.(name, error);
        return { output: fail("internal_error", "Something went wrong. Apologise and offer to take a message.") };
      }
    },
  };
}
