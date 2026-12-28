"use client";

import { Plus, RotateCcw, Save, Trash2, Volume2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { DAY_KEYS, type BusinessSettings, type DayKey, type FaqEntry, type Service } from "@/core/domain/types";
import { Card, CardHeader, buttonClass } from "../ui";
import { useEnglishVoices } from "./use-voices";

const DAY_NAMES: Record<DayKey, string> = { mon: "Monday", tue: "Tuesday", wed: "Wednesday", thu: "Thursday", fri: "Friday", sat: "Saturday", sun: "Sunday" };

const ZONES = [
  "America/Los_Angeles",
  "America/Denver",
  "America/Phoenix",
  "America/Chicago",
  "America/New_York",
  "America/Toronto",
  "America/Anchorage",
  "Pacific/Honolulu",
  "Europe/London",
  "Europe/Berlin",
  "Europe/Kyiv",
  "Australia/Sydney",
];

const input =
  "w-full rounded-lg border border-line bg-canvas px-3 py-2 text-sm text-ink placeholder:text-muted focus:border-copper focus:outline-none disabled:opacity-60";
const labelCls = "mb-1 block text-xs font-medium text-muted";

export function SettingsForm({ initial, lockedReason, canReset }: { initial: BusinessSettings; lockedReason?: string; canReset: boolean }) {
  const router = useRouter();
  const readOnly = Boolean(lockedReason);
  const voices = useEnglishVoices();
  const [s, setS] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ tone: "ok" | "error"; text: string; errors?: string[] }>();

  const update = (fn: (draft: BusinessSettings) => void) =>
    setS((prev) => {
      const next = structuredClone(prev);
      fn(next);
      return next;
    });

  async function save() {
    setSaving(true);
    setNotice(undefined);
    try {
      const res = await fetch("/api/settings", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(s) });
      const data = await res.json();
      if (!res.ok) {
        setNotice({ tone: "error", text: data.message ?? "Some fields need attention.", errors: data.errors });
        return;
      }
      setS(data as BusinessSettings);
      setNotice({ tone: "ok", text: "Settings saved. New calls use them right away." });
      router.refresh();
    } catch {
      setNotice({ tone: "error", text: "Couldn't reach the server." });
    } finally {
      setSaving(false);
    }
  }

  async function resetDemo() {
    if (!window.confirm("Replace all calls, bookings and messages with fresh demo data?")) return;
    const res = await fetch("/api/demo/reset", { method: "POST" });
    setNotice(res.ok ? { tone: "ok", text: "Demo data rebuilt." } : { tone: "error", text: "Reset is turned off on this deployment." });
    if (res.ok) {
      router.refresh();
      window.location.reload();
    }
  }

  function preview() {
    if (!("speechSynthesis" in window)) return;
    const u = new SpeechSynthesisUtterance(s.greeting);
    const v = window.speechSynthesis.getVoices().find((x) => x.name === s.voice.browserVoice);
    if (v) u.voice = v;
    u.rate = s.voice.rate;
    u.pitch = s.voice.pitch;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(u);
  }

  const b = s.business;

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
      className="min-w-0 space-y-6"
    >
      <fieldset disabled={readOnly} className="min-w-0 space-y-6">
        <Card>
          <CardHeader title="Business" id="business-heading" />
          <div className="grid grid-cols-1 gap-4 p-5 sm:grid-cols-2">
            <div>
              <label htmlFor="b-name" className={labelCls}>
                Business name
              </label>
              <input id="b-name" className={input} value={b.name} onChange={(e) => update((d) => void (d.business.name = e.target.value))} />
            </div>
            <div>
              <label htmlFor="b-zone" className={labelCls}>
                Time zone
              </label>
              <select id="b-zone" className={input} value={b.timeZone} onChange={(e) => update((d) => void (d.business.timeZone = e.target.value))}>
                {[...new Set([b.timeZone, ...ZONES])].map((z) => (
                  <option key={z} value={z}>
                    {z.replace(/_/g, " ")}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="b-phone" className={labelCls}>
                Main phone number
              </label>
              <input id="b-phone" className={input} value={b.phone} onChange={(e) => update((d) => void (d.business.phone = e.target.value))} />
            </div>
            <div>
              <label htmlFor="b-transfer" className={labelCls}>
                Transfer calls to (front desk)
              </label>
              <input id="b-transfer" className={input} value={b.transferNumber} onChange={(e) => update((d) => void (d.business.transferNumber = e.target.value))} />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="b-address" className={labelCls}>
                Address
              </label>
              <input id="b-address" className={input} value={b.address} onChange={(e) => update((d) => void (d.business.address = e.target.value))} />
            </div>
          </div>
        </Card>

        <Card>
          <CardHeader title="Greeting and voice" />
          <div className="grid grid-cols-1 gap-4 p-5 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label htmlFor="greeting" className={labelCls}>
                Greeting (the first thing callers hear)
              </label>
              <textarea id="greeting" rows={3} className={input} value={s.greeting} onChange={(e) => update((d) => void (d.greeting = e.target.value))} />
            </div>
            <div>
              <label htmlFor="voice" className={labelCls}>
                Browser voice (test calls)
              </label>
              <select
                id="voice"
                className={input}
                value={s.voice.browserVoice ?? ""}
                onChange={(e) => update((d) => void (d.voice.browserVoice = e.target.value || null))}
              >
                <option value="">Automatic (best English voice)</option>
                {voices.map((v) => (
                  <option key={v} value={v}>
                    {v}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="phone-voice" className={labelCls}>
                ElevenLabs voice id (Vapi export only)
              </label>
              <input
                id="phone-voice"
                className={input}
                placeholder="The phone line uses ELEVENLABS_VOICE_ID"
                value={s.voice.phoneVoiceId}
                onChange={(e) => update((d) => void (d.voice.phoneVoiceId = e.target.value))}
              />
            </div>
            <div>
              <label htmlFor="rate" className={labelCls}>
                Speaking rate: <span className="font-mono">{s.voice.rate.toFixed(2)}</span>
              </label>
              <input
                id="rate"
                type="range"
                min={0.7}
                max={1.4}
                step={0.05}
                value={s.voice.rate}
                onChange={(e) => update((d) => void (d.voice.rate = Number(e.target.value)))}
                className="w-full accent-[var(--color-copper)]"
              />
            </div>
            <div>
              <label htmlFor="pitch" className={labelCls}>
                Pitch: <span className="font-mono">{s.voice.pitch.toFixed(2)}</span>
              </label>
              <input
                id="pitch"
                type="range"
                min={0.6}
                max={1.4}
                step={0.05}
                value={s.voice.pitch}
                onChange={(e) => update((d) => void (d.voice.pitch = Number(e.target.value)))}
                className="w-full accent-[var(--color-copper)]"
              />
            </div>
            <div className="sm:col-span-2">
              <button type="button" onClick={preview} className={buttonClass.secondary}>
                <Volume2 className="size-4" aria-hidden="true" />
                Preview greeting
              </button>
            </div>
          </div>
        </Card>

        <Card>
          <CardHeader title="Business hours" />
          <div className="divide-y divide-line">
            {DAY_KEYS.map((day) => {
              const range = s.hours[day][0];
              const open = Boolean(range);
              return (
                <div key={day} className="grid grid-cols-[110px_1fr] items-center gap-3 px-5 py-3 sm:grid-cols-[140px_120px_1fr]">
                  <span className="text-sm font-medium" id={`day-${day}`}>
                    {DAY_NAMES[day]}
                  </span>
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={open}
                      onChange={(e) => update((d) => void (d.hours[day] = e.target.checked ? [{ open: "09:00", close: "17:00" }] : []))}
                      className="size-4 accent-[var(--color-copper)]"
                    />
                    Open
                  </label>
                  {open ? (
                    <div className="col-span-2 flex items-center gap-2 sm:col-span-1">
                      <label className="sr-only" htmlFor={`${day}-open`}>
                        {DAY_NAMES[day]} opening time
                      </label>
                      <input
                        id={`${day}-open`}
                        type="time"
                        step={900}
                        className={`${input} max-w-36`}
                        value={range!.open}
                        onChange={(e) => update((d) => void (d.hours[day][0]!.open = e.target.value))}
                      />
                      <span className="text-sm text-muted">to</span>
                      <label className="sr-only" htmlFor={`${day}-close`}>
                        {DAY_NAMES[day]} closing time
                      </label>
                      <input
                        id={`${day}-close`}
                        type="time"
                        step={900}
                        className={`${input} max-w-36`}
                        value={range!.close}
                        onChange={(e) => update((d) => void (d.hours[day][0]!.close = e.target.value))}
                      />
                    </div>
                  ) : (
                    <span className="col-span-2 text-sm text-muted sm:col-span-1">Closed</span>
                  )}
                </div>
              );
            })}
          </div>
        </Card>

        <Card>
          <CardHeader
            title="Services"
            aside={
              <button
                type="button"
                className={buttonClass.ghost}
                onClick={() =>
                  update((d) => {
                    const service: Service = { id: `service-${Date.now().toString(36)}`, name: "New service", durationMin: 30, bufferAfterMin: 10, priceUsd: 0, description: "", aliases: [] };
                    d.services.push(service);
                  })
                }
              >
                <Plus className="size-4" aria-hidden="true" /> Add service
              </button>
            }
          />
          <div>
            <table className="block w-full text-sm md:table">
              <caption className="sr-only">Services, durations and prices</caption>
              <thead className="hidden text-left text-xs text-muted md:table-header-group">
                <tr>
                  <th scope="col" className="px-5 py-2 font-medium">
                    Name
                  </th>
                  <th scope="col" className="px-2 py-2 font-medium">
                    Minutes
                  </th>
                  <th scope="col" className="px-2 py-2 font-medium">
                    Buffer after
                  </th>
                  <th scope="col" className="px-2 py-2 font-medium">
                    Price, $
                  </th>
                  <th scope="col" className="px-5 py-2">
                    <span className="sr-only">Remove</span>
                  </th>
                </tr>
              </thead>
              <tbody className="block divide-y divide-line md:table-row-group">
                {s.services.map((svc, i) => (
                  <tr key={svc.id} className="grid grid-cols-3 gap-2 px-5 py-3 md:table-row md:p-0">
                    <td className="col-span-3 md:table-cell md:px-5 md:py-2">
                      <input
                        aria-label="Service name"
                        className={input}
                        value={svc.name}
                        onChange={(e) => update((d) => void (d.services[i]!.name = e.target.value))}
                      />
                    </td>
                    {(["durationMin", "bufferAfterMin", "priceUsd"] as const).map((key) => (
                      <td key={key} className="md:table-cell md:px-2 md:py-2">
                        <span className="mb-1 block text-xs text-muted md:hidden" aria-hidden="true">
                          {key === "durationMin" ? "Minutes" : key === "bufferAfterMin" ? "Buffer after" : "Price, $"}
                        </span>
                        <input
                          aria-label={`${svc.name} ${key === "durationMin" ? "duration in minutes" : key === "bufferAfterMin" ? "buffer minutes" : "price in dollars"}`}
                          type="number"
                          min={0}
                          className={`${input} md:w-24`}
                          value={svc[key]}
                          onChange={(e) => update((d) => void (d.services[i]![key] = Number(e.target.value)))}
                        />
                      </td>
                    ))}
                    <td className="col-span-3 text-right md:table-cell md:px-5 md:py-2">
                      <button
                        type="button"
                        className={buttonClass.ghost}
                        aria-label={`Remove ${svc.name}`}
                        disabled={s.services.length === 1}
                        onClick={() => update((d) => void d.services.splice(i, 1))}
                      >
                        <Trash2 className="size-4" aria-hidden="true" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="border-t border-line px-5 py-3 text-xs text-muted">
            The buffer is cleanup time blocked after each appointment for the same stylist. Team members and which services they offer are fixed in this demo.
          </p>
        </Card>

        <Card>
          <CardHeader
            title="Questions the receptionist can answer"
            aside={
              <button
                type="button"
                className={buttonClass.ghost}
                onClick={() =>
                  update((d) => {
                    const entry: FaqEntry = { id: `faq-${Date.now().toString(36)}`, question: "New question?", answer: "Answer.", keywords: [] };
                    d.faq.push(entry);
                  })
                }
              >
                <Plus className="size-4" aria-hidden="true" /> Add answer
              </button>
            }
          />
          <ul className="divide-y divide-line">
            {s.faq.map((f, i) => (
              <li key={f.id} className="grid gap-3 px-5 py-4 sm:grid-cols-[1fr_1.4fr_auto]">
                <div>
                  <label htmlFor={`faq-q-${f.id}`} className={labelCls}>
                    Question
                  </label>
                  <input id={`faq-q-${f.id}`} className={input} value={f.question} onChange={(e) => update((d) => void (d.faq[i]!.question = e.target.value))} />
                  <label htmlFor={`faq-k-${f.id}`} className={`${labelCls} mt-2`}>
                    Keywords (comma separated)
                  </label>
                  <input
                    id={`faq-k-${f.id}`}
                    className={input}
                    value={f.keywords.join(", ")}
                    onChange={(e) =>
                      update(
                        (d) =>
                          void (d.faq[i]!.keywords = e.target.value
                            .split(",")
                            .map((k) => k.trim())
                            .filter(Boolean)),
                      )
                    }
                  />
                </div>
                <div>
                  <label htmlFor={`faq-a-${f.id}`} className={labelCls}>
                    Answer
                  </label>
                  <textarea id={`faq-a-${f.id}`} rows={4} className={input} value={f.answer} onChange={(e) => update((d) => void (d.faq[i]!.answer = e.target.value))} />
                </div>
                <div className="self-end">
                  <button type="button" className={buttonClass.ghost} aria-label={`Remove “${f.question}”`} onClick={() => update((d) => void d.faq.splice(i, 1))}>
                    <Trash2 className="size-4" aria-hidden="true" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      </fieldset>

      <div className="sticky bottom-0 z-10 -mx-4 flex flex-wrap items-center gap-3 border-t border-line bg-canvas/95 px-4 py-3 backdrop-blur sm:mx-0 sm:rounded-xl sm:border">
        <button type="submit" className={buttonClass.primary} disabled={saving || readOnly}>
          <Save className="size-4" aria-hidden="true" />
          {saving ? "Saving…" : "Save settings"}
        </button>
        {canReset && (
          <button type="button" className={buttonClass.secondary} onClick={() => void resetDemo()}>
            <RotateCcw className="size-4" aria-hidden="true" />
            Reset demo data
          </button>
        )}
        {lockedReason && <p className="text-sm text-muted">{lockedReason}</p>}
        <div role="status" aria-live="polite" className="text-sm">
          {notice && (
            <span className={notice.tone === "ok" ? "text-fern" : "text-rose"}>
              {notice.text}
              {notice.errors && notice.errors.length > 0 && <span className="block text-xs">{notice.errors.slice(0, 3).join(" · ")}</span>}
            </span>
          )}
        </div>
      </div>
    </form>
  );
}
