import { DateTime } from "luxon";

export function inZone(iso: string, zone: string): DateTime {
  return DateTime.fromISO(iso).setZone(zone);
}

export function formatDay(iso: string, zone: string, now: DateTime = DateTime.now()): string {
  const dt = inZone(iso, zone);
  const today = now.setZone(zone).startOf("day");
  const diff = Math.round(dt.startOf("day").diff(today, "days").days);
  if (diff === 0) return "Today";
  if (diff === -1) return "Yesterday";
  if (diff === 1) return "Tomorrow";
  return dt.toFormat("ccc, LLL d");
}

export function formatTime(iso: string, zone: string): string {
  return inZone(iso, zone).toFormat("h:mm a");
}

export function formatDayTime(iso: string, zone: string, now?: DateTime): string {
  return `${formatDay(iso, zone, now)}, ${formatTime(iso, zone)}`;
}

export function formatDuration(seconds?: number): string {
  if (!seconds) return "—";
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return m ? `${m}m ${String(s).padStart(2, "0")}s` : `${s}s`;
}

export function formatMs(ms?: number): string {
  if (ms === undefined) return "—";
  if (ms < 1) return "<1 ms";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(1)} s`;
}

/** Offset from the start of the call, "+01:05". */
export function formatOffset(fromIso: string, toIso: string): string {
  const sec = Math.max(0, Math.round((Date.parse(toIso) - Date.parse(fromIso)) / 1000));
  return `+${String(Math.floor(sec / 60)).padStart(2, "0")}:${String(sec % 60).padStart(2, "0")}`;
}

export function percentile(values: number[], p: number): number | undefined {
  if (!values.length) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[index];
}
