import type { ToolEvent } from "@/core/domain/types";

const LABELS: Record<string, string> = {
  get_business_info: "Business info",
  check_availability: "Check availability",
  find_appointments: "Find appointments",
  book_appointment: "Book appointment",
  reschedule_appointment: "Reschedule",
  cancel_appointment: "Cancel appointment",
  take_message: "Take message",
  transfer_call: "Transfer call",
  end_call: "End call",
};

type Obj = Record<string, unknown>;

function str(v: unknown): string {
  return typeof v === "string" ? v : v === undefined || v === null ? "" : JSON.stringify(v);
}

/** Human-readable one-liners for the tool timeline. Raw JSON stays available next to them. */
export function describeToolEvent(event: Pick<ToolEvent, "name" | "input" | "output" | "ok">): { label: string; request: string; result: string } {
  const input = (event.input ?? {}) as Obj;
  const output = (event.output ?? {}) as Obj;
  const label = LABELS[event.name] ?? event.name;
  if (!event.ok) {
    return { label, request: summarizeInput(event.name, input), result: str(output.message) || str(output.error) || "Failed" };
  }
  return { label, request: summarizeInput(event.name, input), result: summarizeOutput(event.name, output) };
}

function summarizeInput(name: string, input: Obj): string {
  switch (name) {
    case "get_business_info":
      return `“${str(input.topic)}”`;
    case "check_availability":
      return [input.service, input.date, input.time, input.when && `“${str(input.when)}”`, input.staff && `with ${str(input.staff)}`]
        .filter(Boolean)
        .map(str)
        .join(" · ");
    case "find_appointments":
      return str(input.phone ?? input.code ?? "caller ID");
    case "book_appointment":
      return `${str(input.service)} for ${str(input.customer_name)}`;
    case "reschedule_appointment":
      return `to ${str(input.new_start)}`;
    case "cancel_appointment":
      return str(input.reason) || "requested by caller";
    case "take_message":
      return `from ${str(input.caller_name)}${input.for_whom ? ` for ${str(input.for_whom)}` : ""}`;
    default:
      return str(input.reason);
  }
}

function summarizeOutput(name: string, output: Obj): string {
  const appt = (output.appointment ?? {}) as Obj;
  switch (name) {
    case "get_business_info": {
      const answers = (output.answers as Obj[] | undefined) ?? [];
      return str(answers[0]?.answer);
    }
    case "check_availability": {
      const slots = (output.slots as Obj[] | undefined) ?? [];
      const requested = output.requested as Obj | undefined;
      const head = requested ? (requested.available ? "Requested time is free" : `Requested time unavailable`) : `${slots.length} option${slots.length === 1 ? "" : "s"}`;
      return slots.length ? `${head}: ${slots.map((s) => `${str(s.label)} (${str(s.staff)})`).join("; ")}` : `${head}; nothing found`;
    }
    case "find_appointments": {
      const list = (output.appointments as Obj[] | undefined) ?? [];
      return list.length ? list.map((a) => `${str(a.service)} ${str(a.label)}`).join("; ") : "No upcoming appointments";
    }
    case "book_appointment":
    case "reschedule_appointment":
    case "cancel_appointment": {
      const sms = (output.sms ?? {}) as Obj;
      const verb = name === "book_appointment" ? "Booked" : name === "reschedule_appointment" ? "Moved to" : "Cancelled";
      return `${verb} ${str(appt.label)} with ${str(appt.staff)} · ${str(appt.code)} · SMS ${str(sms.status)}`;
    }
    case "take_message":
      return `Saved for ${str(output.for_whom)}`;
    case "transfer_call":
      return `Transferring to ${str(output.transfer_to)}`;
    case "end_call":
      return "Call ended";
    default:
      return "OK";
  }
}
