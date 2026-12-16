import { CalendarCheck, CalendarClock, CalendarX, CircleAlert, Info, MessageSquareText, PhoneForwarded, PhoneOff, Search, Wrench } from "lucide-react";
import type { ToolEvent } from "@/core/domain/types";
import { formatMs } from "@/lib/format";
import { describeToolEvent } from "@/lib/tool-format";

const ICONS: Record<string, typeof Wrench> = {
  get_business_info: Info,
  check_availability: CalendarClock,
  find_appointments: Search,
  book_appointment: CalendarCheck,
  reschedule_appointment: CalendarClock,
  cancel_appointment: CalendarX,
  take_message: MessageSquareText,
  transfer_call: PhoneForwarded,
  end_call: PhoneOff,
};

export function ToolEventItem({ event, offset }: { event: ToolEvent; offset?: string }) {
  const Icon = ICONS[event.name] ?? Wrench;
  const d = describeToolEvent(event);
  return (
    <li className="relative pl-9" data-tool={event.name}>
      <span
        className={`absolute top-0 left-0 grid size-6 place-items-center rounded-full ${event.ok ? "bg-plum-soft text-plum" : "bg-rose-soft text-rose"}`}
        aria-hidden="true"
      >
        {event.ok ? <Icon className="size-3.5" /> : <CircleAlert className="size-3.5" />}
      </span>
      <p className="flex flex-wrap items-baseline gap-x-2 text-sm">
        <span className="font-semibold">{d.label}</span>
        <code className="font-mono text-[11px] text-muted">{event.name}</code>
        <span className="ml-auto font-mono text-[11px] text-muted">
          {offset ? `${offset} · ` : ""}
          {formatMs(event.durationMs)}
        </span>
      </p>
      {d.request && <p className="mt-0.5 text-xs text-muted">{d.request}</p>}
      <p className={`mt-1 text-xs ${event.ok ? "text-ink" : "text-rose"}`}>
        {event.ok ? "" : "Error: "}
        {d.result}
      </p>
      <details className="mt-1 text-xs">
        <summary className="inline-block cursor-pointer py-1 text-muted hover:text-ink">Raw JSON</summary>
        <pre className="mt-1 max-h-56 overflow-auto rounded-lg bg-sunken p-2 font-mono text-[11px] leading-snug whitespace-pre-wrap">
          {JSON.stringify({ input: event.input, output: event.output }, null, 2)}
        </pre>
      </details>
    </li>
  );
}

export function ToolTimeline({ events, live }: { events: ToolEvent[]; live?: boolean }) {
  return (
    <section aria-labelledby="tools-heading" className="rounded-2xl border border-line bg-surface shadow-[var(--shadow-card)]">
      <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
        <h2 id="tools-heading" className="text-sm font-semibold">
          Tool calls
        </h2>
        <span className="font-mono text-xs text-muted">{events.length}</span>
      </div>
      {events.length === 0 ? (
        <p className="px-5 py-8 text-sm text-muted">
          {live ? "Tool calls show up here as the agent checks availability, books, texts and transfers." : "No tool calls yet."}
        </p>
      ) : (
        <ol className="space-y-5 px-5 py-5">
          {events.map((e) => (
            <ToolEventItem key={e.id} event={e} />
          ))}
        </ol>
      )}
    </section>
  );
}
