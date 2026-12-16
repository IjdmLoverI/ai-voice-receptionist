import type { CallRecord, Channel } from "@/core/domain/types";
import { formatPhone } from "@/core/nlu/entities";

type Obj = Record<string, unknown>;

/** The caller's name if a tool learned it, otherwise their number or channel. */
export function callerLabel(call: CallRecord): { name: string; detail: string } {
  let name: string | undefined;
  for (const e of call.events) {
    const input = (e.input ?? {}) as Obj;
    const output = (e.output ?? {}) as Obj;
    const fromInput = input.customer_name ?? input.caller_name;
    const fromOutput = ((output.appointment ?? {}) as Obj).customer_name ?? ((output.appointments as Obj[] | undefined)?.[0]?.customer_name as string | undefined);
    const found = (typeof fromInput === "string" && fromInput) || (typeof fromOutput === "string" && fromOutput);
    if (found) {
      name = found;
      break;
    }
  }
  const detail = call.from ? formatPhone(call.from) : CHANNEL_LABEL[call.channel];
  return { name: name ?? (call.from ? formatPhone(call.from) : call.channel === "web" ? "Web caller" : "Unknown caller"), detail };
}

export const CHANNEL_LABEL: Record<Channel, string> = {
  web: "Browser call",
  phone: "Phone (Twilio)",
  simulated: "Simulated phone",
};

export function agentLatencies(call: CallRecord): number[] {
  return call.turns.filter((t) => t.role === "agent" && t.latency && call.turns.indexOf(t) > 0).map((t) => t.latency!.totalMs);
}
