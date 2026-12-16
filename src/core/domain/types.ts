export const DAY_KEYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export type DayKey = (typeof DAY_KEYS)[number];

/** Wall-clock range in the business time zone, "HH:mm" (close may be "24:00"). */
export interface TimeRange {
  open: string;
  close: string;
}

export interface Service {
  id: string;
  name: string;
  durationMin: number;
  /** Cleanup time blocked after the appointment for the same staff member. */
  bufferAfterMin: number;
  priceUsd: number;
  description: string;
  aliases: string[];
}

export interface StaffMember {
  id: string;
  name: string;
  role: string;
  serviceIds: string[];
  daysOff: DayKey[];
  color: string;
}

export interface Closure {
  date: string;
  reason: string;
}

export interface FaqEntry {
  id: string;
  question: string;
  answer: string;
  keywords: string[];
}

export interface BusinessProfile {
  name: string;
  tagline: string;
  phone: string;
  transferNumber: string;
  address: string;
  timeZone: string;
  website: string;
  email: string;
}

export interface BookingRules {
  slotStepMin: number;
  minLeadMin: number;
  maxDaysAhead: number;
  cancellationNoticeHours: number;
}

export interface VoiceSettings {
  /** Preferred `speechSynthesis` voice name in the browser; null picks an English default. */
  browserVoice: string | null;
  rate: number;
  pitch: number;
  /** Voice id used by the phone TTS provider (ElevenLabs). */
  phoneVoiceId: string;
}

export interface BusinessSettings {
  business: BusinessProfile;
  hours: Record<DayKey, TimeRange[]>;
  closures: Closure[];
  services: Service[];
  staff: StaffMember[];
  booking: BookingRules;
  greeting: string;
  voice: VoiceSettings;
  faq: FaqEntry[];
}

export type AppointmentStatus = "booked" | "cancelled";

export interface AppointmentChange {
  at: string;
  action: "booked" | "rescheduled" | "cancelled";
  detail: string;
}

export interface Appointment {
  id: string;
  code: string;
  serviceId: string;
  staffId: string;
  /** ISO instant in UTC. */
  start: string;
  end: string;
  customerName: string;
  customerPhone: string;
  status: AppointmentStatus;
  notes?: string;
  callId?: string;
  calendarEventId?: string;
  createdAt: string;
  updatedAt: string;
  history: AppointmentChange[];
}

export interface CallerMessage {
  id: string;
  callId?: string;
  callerName: string;
  callerPhone: string;
  forWhom: string;
  body: string;
  urgent: boolean;
  status: "new" | "done";
  createdAt: string;
}

export type SmsKind = "confirmation" | "reschedule" | "cancellation" | "message-receipt";

export interface SmsMessage {
  id: string;
  to: string;
  body: string;
  kind: SmsKind;
  provider: "outbox" | "twilio";
  status: "demo" | "sent" | "failed";
  providerId?: string;
  error?: string;
  appointmentId?: string;
  callId?: string;
  createdAt: string;
}

export type Channel = "web" | "phone" | "simulated";
export type BrainKind = "demo" | "anthropic" | "openai";
export type CallStatus = "active" | "completed" | "transferred" | "abandoned";
export type CallOutcome =
  | "booked"
  | "rescheduled"
  | "cancelled"
  | "message"
  | "transferred"
  | "answered"
  | "no-action";
export type Sentiment = "positive" | "neutral" | "negative";

export interface TurnLatency {
  /** NLU or LLM time, excluding tools. */
  understandMs: number;
  toolsMs: number;
  /** Server time from receiving the caller's text to having the reply. */
  totalMs: number;
  /** Reported by the transport: speech end to final transcript. */
  sttMs?: number;
  /** Reported by the transport: request sent to reply received. */
  roundTripMs?: number;
  /** Reported by the transport: reply received to first audio played. */
  ttsStartMs?: number;
}

export interface Turn {
  id: string;
  role: "caller" | "agent";
  text: string;
  at: string;
  interrupted?: boolean;
  /** For an interrupted agent turn: the part the caller actually heard. */
  heardText?: string;
  latency?: TurnLatency;
}

export interface ToolEvent {
  id: string;
  turnId: string;
  name: string;
  input: unknown;
  output: unknown;
  ok: boolean;
  at: string;
  durationMs: number;
}

export interface CallControl {
  action: "transfer" | "end";
  reason: string;
  transferTo?: string;
}

export interface CallRecord {
  id: string;
  channel: Channel;
  brain: BrainKind;
  from?: string;
  providerCallId?: string;
  startedAt: string;
  lastActivityAt: string;
  endedAt?: string;
  durationSec?: number;
  status: CallStatus;
  outcome?: CallOutcome;
  sentiment?: Sentiment;
  sentimentScore?: number;
  summary?: string;
  turns: Turn[];
  events: ToolEvent[];
  control?: CallControl;
  appointmentIds: string[];
  /** Brain-specific conversation state (dialog slots or LLM history). */
  state: unknown;
}

export interface Db {
  version: 1;
  meta: { seededAt?: string; createdAt: string };
  settings: BusinessSettings;
  appointments: Appointment[];
  calls: CallRecord[];
  messages: CallerMessage[];
  outbox: SmsMessage[];
}
