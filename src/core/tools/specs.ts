import { z } from "zod";

/** JSON Schema shape shared by the Anthropic, OpenAI, Vapi and Retell tool definitions. */
export interface JsonSchemaObject {
  type: "object";
  properties: Record<string, { type: string; description: string; enum?: string[] }>;
  required: string[];
  additionalProperties: false;
  [key: string]: unknown;
}

export interface ToolSpec {
  name: ToolName;
  description: string;
  parameters: JsonSchemaObject;
}

export const TOOL_NAMES = [
  "get_business_info",
  "check_availability",
  "find_appointments",
  "book_appointment",
  "reschedule_appointment",
  "cancel_appointment",
  "take_message",
  "transfer_call",
  "end_call",
] as const;
export type ToolName = (typeof TOOL_NAMES)[number];

const str = (description: string) => ({ type: "string", description });

export const TOOL_SPECS: ToolSpec[] = [
  {
    name: "get_business_info",
    description:
      "Look up facts about the business: opening hours (for a specific day too), address, parking, services and prices, team, payment, policies. Use it for every factual question instead of answering from memory.",
    parameters: {
      type: "object",
      properties: { topic: str("The caller's question in a few words, e.g. 'hours on Saturday' or 'price of highlights'.") },
      required: ["topic"],
      additionalProperties: false,
    },
  },
  {
    name: "check_availability",
    description:
      "Find bookable times for a service. Pass either `date` and optionally `time`, or a natural-language `when` such as 'next Tuesday afternoon'. Returns up to three options; if an exact time was asked for, says whether it is free and suggests the nearest alternatives. Never offer a time this tool did not return.",
    parameters: {
      type: "object",
      properties: {
        service: str("Service id or name, e.g. 'short-cut' or 'highlights'."),
        date: str("Local date YYYY-MM-DD in the business time zone."),
        time: str("Local time HH:mm (24-hour) in the business time zone."),
        when: str("Natural-language day/time from the caller, used when date/time are not set."),
        staff: str("Preferred team member's name, if the caller asked for one."),
        exclude_appointment_id: str("When rescheduling, the appointment being moved, so its own slot counts as free."),
      },
      required: ["service"],
      additionalProperties: false,
    },
  },
  {
    name: "find_appointments",
    description:
      "Find the caller's upcoming appointments by phone number or confirmation code, before rescheduling or cancelling.",
    parameters: {
      type: "object",
      properties: {
        phone: str("Phone number on the booking."),
        code: str("Confirmation code, e.g. CF-482193."),
      },
      required: [],
      additionalProperties: false,
    },
  },
  {
    name: "book_appointment",
    description:
      "Book an appointment after the caller has confirmed the service, the exact time from check_availability, their name and their phone number. Sends an SMS confirmation.",
    parameters: {
      type: "object",
      properties: {
        service: str("Service id or name."),
        start: str("Start time exactly as returned by check_availability (ISO 8601 with offset)."),
        staff: str("Team member's name or id from the chosen slot."),
        customer_name: str("Caller's full name."),
        customer_phone: str("Caller's phone number."),
        notes: str("Anything the stylist should know."),
      },
      required: ["service", "start", "customer_name", "customer_phone"],
      additionalProperties: false,
    },
  },
  {
    name: "reschedule_appointment",
    description:
      "Move an existing appointment to a new time the caller confirmed (check it with check_availability first). Sends an SMS with the new time.",
    parameters: {
      type: "object",
      properties: {
        appointment_id: str("Id from find_appointments."),
        new_start: str("New start time as returned by check_availability (ISO 8601 with offset)."),
        staff: str("Team member for the new time, if it changes."),
      },
      required: ["appointment_id", "new_start"],
      additionalProperties: false,
    },
  },
  {
    name: "cancel_appointment",
    description: "Cancel an appointment after the caller confirmed which one. Sends an SMS. Mention the cancellation policy if the result says it is late.",
    parameters: {
      type: "object",
      properties: {
        appointment_id: str("Id from find_appointments."),
        reason: str("Why the caller is cancelling, if they said."),
      },
      required: ["appointment_id"],
      additionalProperties: false,
    },
  },
  {
    name: "take_message",
    description: "Record a message for the team when the caller asks for a callback or someone who is not available.",
    parameters: {
      type: "object",
      properties: {
        caller_name: str("Caller's name."),
        caller_phone: str("Number to call back."),
        message: str("The message, in the caller's words, short."),
        for_whom: str("Team member the message is for, or 'front desk'."),
        urgent: { type: "boolean", description: "True if the caller says it is urgent." },
      },
      required: ["caller_name", "caller_phone", "message"],
      additionalProperties: false,
    },
  },
  {
    name: "transfer_call",
    description:
      "Transfer the call to a human at the front desk when the caller asks for a person, is upset, or needs something the tools cannot do. If the desk is closed the result says so; offer to take a message.",
    parameters: {
      type: "object",
      properties: { reason: str("Short reason for the transfer.") },
      required: ["reason"],
      additionalProperties: false,
    },
  },
  {
    name: "end_call",
    description: "End the call after saying goodbye, once the caller has nothing else.",
    parameters: {
      type: "object",
      properties: { reason: str("Why the call is ending, e.g. 'caller said goodbye'.") },
      required: [],
      additionalProperties: false,
    },
  },
];

const optionalText = z.string().trim().min(1).optional().nullable();

export const TOOL_INPUTS = {
  get_business_info: z.object({ topic: z.string().trim().min(1) }),
  check_availability: z.object({
    service: z.string().trim().min(1),
    date: optionalText,
    time: optionalText,
    when: optionalText,
    staff: optionalText,
    exclude_appointment_id: optionalText,
  }),
  find_appointments: z.object({ phone: optionalText, code: optionalText }),
  book_appointment: z.object({
    service: z.string().trim().min(1),
    start: z.string().trim().min(1),
    staff: optionalText,
    customer_name: z.string().trim().min(1),
    customer_phone: z.string().trim().min(1),
    notes: optionalText,
  }),
  reschedule_appointment: z.object({
    appointment_id: z.string().trim().min(1),
    new_start: z.string().trim().min(1),
    staff: optionalText,
  }),
  cancel_appointment: z.object({ appointment_id: z.string().trim().min(1), reason: optionalText }),
  take_message: z.object({
    caller_name: z.string().trim().min(1),
    caller_phone: z.string().trim().min(1),
    message: z.string().trim().min(1),
    for_whom: optionalText,
    urgent: z.boolean().optional().nullable(),
  }),
  transfer_call: z.object({ reason: z.string().trim().min(1) }),
  end_call: z.object({ reason: optionalText }),
} satisfies Record<ToolName, z.ZodType>;

export type ToolInput<N extends ToolName> = z.infer<(typeof TOOL_INPUTS)[N]>;

export function isToolName(name: string): name is ToolName {
  return (TOOL_NAMES as readonly string[]).includes(name);
}
