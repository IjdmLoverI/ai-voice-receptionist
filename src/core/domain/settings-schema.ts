import { DateTime } from "luxon";
import { z } from "zod";
import { DAY_KEYS, type BusinessSettings } from "./types";
import { normalizePhone } from "../nlu/entities";

const hhmm = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$|^24:00$/, "Use HH:mm");
const minutes = (v: string) => Number(v.slice(0, 2)) * 60 + Number(v.slice(3, 5));
const phone = z
  .string()
  .trim()
  .refine((v) => normalizePhone(v) !== undefined, "Enter a full phone number")
  .transform((v) => normalizePhone(v)!);

const range = z
  .object({ open: hhmm, close: hhmm })
  .refine((r) => minutes(r.close) > minutes(r.open), { message: "Closing time must be after opening time", path: ["close"] });

const dayKey = z.enum(DAY_KEYS);

export const SettingsSchema = z.object({
  business: z.object({
    name: z.string().trim().min(2).max(80),
    tagline: z.string().trim().max(160),
    phone,
    transferNumber: phone,
    address: z.string().trim().min(5).max(160),
    timeZone: z.string().refine((zone) => DateTime.now().setZone(zone).isValid, "Unknown time zone"),
    website: z.string().trim().max(120),
    email: z.string().trim().max(120),
  }),
  hours: z.object(Object.fromEntries(DAY_KEYS.map((d) => [d, z.array(range).max(3)])) as Record<(typeof DAY_KEYS)[number], z.ZodArray<typeof range>>),
  closures: z.array(z.object({ date: z.iso.date(), reason: z.string().trim().min(1).max(80) })).max(60),
  services: z
    .array(
      z.object({
        id: z.string().regex(/^[a-z0-9-]{2,40}$/),
        name: z.string().trim().min(2).max(60),
        durationMin: z.number().int().min(10).max(480),
        bufferAfterMin: z.number().int().min(0).max(60),
        priceUsd: z.number().min(0).max(5000),
        description: z.string().trim().max(240),
        aliases: z.array(z.string().trim().min(2).max(40)).max(20),
      }),
    )
    .min(1)
    .max(30)
    .refine((list) => new Set(list.map((s) => s.id)).size === list.length, "Service ids must be unique"),
  staff: z
    .array(
      z.object({
        id: z.string().regex(/^[a-z0-9-]{2,40}$/),
        name: z.string().trim().min(2).max(40),
        role: z.string().trim().max(60),
        serviceIds: z.array(z.string()),
        daysOff: z.array(dayKey),
        color: z.string().regex(/^#[0-9a-f]{6}$/i),
      }),
    )
    .min(1)
    .max(20),
  booking: z.object({
    slotStepMin: z.union([z.literal(5), z.literal(10), z.literal(15), z.literal(20), z.literal(30), z.literal(60)]),
    minLeadMin: z.number().int().min(0).max(7 * 24 * 60),
    maxDaysAhead: z.number().int().min(1).max(365),
    cancellationNoticeHours: z.number().int().min(0).max(168),
  }),
  greeting: z.string().trim().min(10).max(400),
  voice: z.object({
    browserVoice: z.string().max(120).nullable(),
    rate: z.number().min(0.5).max(2),
    pitch: z.number().min(0).max(2),
    phoneVoiceId: z.string().trim().max(64),
  }),
  faq: z
    .array(
      z.object({
        id: z.string().regex(/^[a-z0-9-]{2,40}$/),
        question: z.string().trim().min(3).max(160),
        answer: z.string().trim().min(3).max(600),
        keywords: z.array(z.string().trim().min(2).max(40)).max(20),
      }),
    )
    .max(60),
});

/** Validates edited settings and drops staff links to services that no longer exist. */
export function parseSettings(input: unknown): { ok: true; settings: BusinessSettings } | { ok: false; errors: string[] } {
  const parsed = SettingsSchema.safeParse(input);
  if (!parsed.success) return { ok: false, errors: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`) };
  const settings = parsed.data as BusinessSettings;
  const ids = new Set(settings.services.map((s) => s.id));
  settings.staff = settings.staff.map((s) => ({ ...s, serviceIds: s.serviceIds.filter((id) => ids.has(id)) }));
  return { ok: true, settings };
}
