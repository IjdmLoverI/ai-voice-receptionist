import { ChevronLeft, ChevronRight, PhoneCall } from "lucide-react";
import { DateTime } from "luxon";
import type { Metadata } from "next";
import Link from "next/link";
import { Card, PageHeader, buttonClass } from "@/components/ui";
import type { Appointment, BusinessSettings } from "@/core/domain/types";
import { findService, findStaff, openingWindows } from "@/core/scheduling/engine";
import { minutesOfDay } from "@/core/scheduling/time";
import { readDb } from "@/server/runtime";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Bookings" };

const HOUR_PX = 56;

interface Placed {
  appt: Appointment;
  startMin: number;
  endMin: number;
  lane: number;
  lanes: number;
}

/** Side-by-side lanes for appointments that overlap in time (different stylists). */
function layoutDay(appts: Appointment[], zone: string): Placed[] {
  const items = appts
    .map((appt) => ({
      appt,
      startMin: minutesOfDay(DateTime.fromISO(appt.start).setZone(zone)),
      endMin: minutesOfDay(DateTime.fromISO(appt.end).setZone(zone)) || 24 * 60,
      lane: 0,
      lanes: 1,
    }))
    .sort((a, b) => a.startMin - b.startMin);
  const groups: Placed[][] = [];
  let group: Placed[] = [];
  let groupEnd = -1;
  for (const item of items) {
    if (item.startMin >= groupEnd && group.length) {
      groups.push(group);
      group = [];
    }
    const used = new Set(group.filter((g) => g.endMin > item.startMin).map((g) => g.lane));
    let lane = 0;
    while (used.has(lane)) lane++;
    item.lane = lane;
    group.push(item);
    groupEnd = Math.max(groupEnd, item.endMin);
  }
  if (group.length) groups.push(group);
  for (const g of groups) {
    const lanes = Math.max(...g.map((x) => x.lane)) + 1;
    for (const x of g) x.lanes = lanes;
  }
  return items;
}

function gridBounds(settings: BusinessSettings): { start: number; end: number } {
  const all = Object.values(settings.hours).flat();
  const toMin = (v: string) => Number(v.slice(0, 2)) * 60 + Number(v.slice(3, 5));
  if (!all.length) return { start: 9 * 60, end: 18 * 60 };
  return { start: Math.floor(Math.min(...all.map((r) => toMin(r.open))) / 60) * 60, end: Math.ceil(Math.max(...all.map((r) => toMin(r.close))) / 60) * 60 };
}

export default async function BookingsPage({ searchParams }: { searchParams: Promise<{ week?: string }> }) {
  const { week } = await searchParams;
  const db = await readDb();
  const settings = db.settings;
  const zone = settings.business.timeZone;
  const now = DateTime.now().setZone(zone);
  const requested = week ? DateTime.fromISO(week, { zone }) : now;
  const monday = (requested.isValid ? requested : now).startOf("week");
  const days = Array.from({ length: 7 }, (_, i) => monday.plus({ days: i }));
  const weekEnd = monday.plus({ days: 7 });
  const inWeek = db.appointments
    .filter((a) => a.status === "booked")
    .filter((a) => {
      const t = DateTime.fromISO(a.start);
      return t >= monday && t < weekEnd;
    });
  const byAi = inWeek.filter((a) => a.callId).length;
  const bounds = gridBounds(settings);
  const hours = Array.from({ length: (bounds.end - bounds.start) / 60 }, (_, i) => bounds.start / 60 + i);
  const label = `${monday.toFormat("LLL d")} – ${monday.plus({ days: 6 }).toFormat(monday.month === monday.plus({ days: 6 }).month ? "d, yyyy" : "LLL d, yyyy")}`;
  const iso = (d: DateTime) => d.toISODate()!;

  return (
    <>
      <PageHeader
        title="Bookings"
        description={`${inWeek.length} appointment${inWeek.length === 1 ? "" : "s"} this week, ${byAi} booked by the AI receptionist. Times are in ${zone.replace("_", " ")}.`}
        actions={
          <nav aria-label="Week" className="flex items-center gap-2">
            <Link href={`/bookings?week=${iso(monday.minus({ weeks: 1 }))}`} className={buttonClass.secondary} aria-label="Previous week">
              <ChevronLeft className="size-4" aria-hidden="true" />
            </Link>
            <Link href="/bookings" className={buttonClass.secondary}>
              This week
            </Link>
            <Link href={`/bookings?week=${iso(monday.plus({ weeks: 1 }))}`} className={buttonClass.secondary} aria-label="Next week">
              <ChevronRight className="size-4" aria-hidden="true" />
            </Link>
          </nav>
        }
      />
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold" data-testid="week-label">
          {label}
        </h2>
        <ul className="flex flex-wrap gap-3 text-sm" aria-label="Team colors">
          {settings.staff.map((s) => (
            <li key={s.id} className="flex items-center gap-1.5">
              <span className="size-3 rounded-sm" style={{ background: s.color }} aria-hidden="true" />
              {s.name}
            </li>
          ))}
          <li className="flex items-center gap-1.5 text-muted">
            <PhoneCall className="size-3.5" aria-hidden="true" /> booked by AI
          </li>
        </ul>
      </div>

      {/* Week grid on wider screens */}
      <Card className="hidden overflow-x-auto md:block">
        <div className="grid min-w-[880px] grid-cols-[56px_repeat(7,minmax(0,1fr))]">
          <div className="border-b border-line" />
          {days.map((d) => {
            const today = d.hasSame(now, "day");
            return (
              <div key={iso(d)} className="border-b border-l border-line px-2 py-2.5 text-center">
                <p className={`text-xs font-medium tracking-wide uppercase ${today ? "text-copper" : "text-muted"}`}>{d.toFormat("ccc")}</p>
                <p className={`mx-auto mt-0.5 grid size-8 place-items-center rounded-full font-mono text-sm ${today ? "bg-copper text-white dark:text-canvas" : ""}`}>
                  {d.day}
                </p>
              </div>
            );
          })}

          <div className="relative" style={{ height: hours.length * HOUR_PX }}>
            {hours.map((h, i) => (
              <span key={h} className={`absolute right-2 font-mono text-[11px] text-muted ${i === 0 ? "translate-y-1" : "-translate-y-1/2"}`} style={{ top: i * HOUR_PX }}>
                {DateTime.fromObject({ hour: h }).toFormat("h a")}
              </span>
            ))}
          </div>
          {days.map((d) => {
            const windows = openingWindows(settings, iso(d));
            const placed = layoutDay(
              inWeek.filter((a) => DateTime.fromISO(a.start).setZone(zone).hasSame(d, "day")),
              zone,
            );
            return (
              <div key={iso(d)} className="relative border-l border-line" style={{ height: hours.length * HOUR_PX }}>
                {hours.map((h, i) => (
                  <div key={h} className="absolute inset-x-0 border-t border-line/70" style={{ top: i * HOUR_PX }} />
                ))}
                {windows.length === 0 ? (
                  <div className="absolute inset-0 grid place-items-center bg-sunken/70">
                    <span className="text-xs font-medium text-muted">Closed</span>
                  </div>
                ) : (
                  windows.map((w, i) => {
                    const open = minutesOfDay(w.start);
                    const close = minutesOfDay(w.end) || 24 * 60;
                    return (
                      <div key={i}>
                        <div className="absolute inset-x-0 top-0 bg-sunken/70" style={{ height: ((open - bounds.start) / 60) * HOUR_PX }} />
                        <div className="absolute inset-x-0 bottom-0 bg-sunken/70" style={{ height: ((bounds.end - close) / 60) * HOUR_PX }} />
                      </div>
                    );
                  })
                )}
                {placed.map(({ appt, startMin, endMin, lane, lanes }) => {
                  const staff = findStaff(settings, appt.staffId);
                  const service = findService(settings, appt.serviceId);
                  const top = ((startMin - bounds.start) / 60) * HOUR_PX;
                  const height = Math.max(24, ((endMin - startMin) / 60) * HOUR_PX - 2);
                  const time = DateTime.fromISO(appt.start).setZone(zone).toFormat("h:mm");
                  const aiIcon = appt.callId && <PhoneCall className="inline size-2.5" aria-hidden="true" />;
                  // Short slots (a 20-minute trim) get a single line so the name stays readable.
                  const content =
                    height < 40 ? (
                      <span className="block truncate">
                        <span className="font-mono text-[10px] opacity-80">{time}</span> <span className="font-semibold">{appt.customerName}</span> {aiIcon}
                      </span>
                    ) : (
                      <>
                        <span className="block font-mono text-[10px] opacity-80">
                          {time} {aiIcon}
                        </span>
                        <span className="block truncate font-semibold">{appt.customerName}</span>
                        {height > 44 && <span className="block truncate opacity-80">{service?.name}</span>}
                      </>
                    );
                  const style = {
                    top,
                    height,
                    left: `calc(${(lane / lanes) * 100}% + 3px)`,
                    width: `calc(${100 / lanes}% - 6px)`,
                    borderColor: staff?.color,
                    background: `color-mix(in srgb, ${staff?.color ?? "#888"} 14%, var(--color-surface))`,
                  };
                  const aria = `${appt.customerName}, ${service?.name} with ${staff?.name}, ${DateTime.fromISO(appt.start).setZone(zone).toFormat("cccc h:mm a")}`;
                  const className = "absolute overflow-hidden rounded-md border-l-[3px] px-1.5 py-1 text-[11px] leading-tight text-ink shadow-sm";
                  return appt.callId ? (
                    <Link key={appt.id} href={`/calls/${appt.callId}`} className={`${className} hover:ring-2 hover:ring-copper/40`} style={style} aria-label={`${aria}. Open the call`} title={aria} data-testid="booking">
                      {content}
                    </Link>
                  ) : (
                    <div key={appt.id} className={className} style={style} aria-label={aria} title={aria} role="group" data-testid="booking">
                      {content}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      </Card>

      {/* Agenda on small screens */}
      <div className="space-y-4 md:hidden" data-testid="agenda">
        {days.map((d) => {
          const list = inWeek
            .filter((a) => DateTime.fromISO(a.start).setZone(zone).hasSame(d, "day"))
            .sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
          const closed = openingWindows(settings, iso(d)).length === 0;
          return (
            <Card key={iso(d)}>
              <h3 className="border-b border-line px-4 py-2.5 text-sm font-semibold">
                {d.toFormat("cccc, LLL d")}
                {closed && <span className="ml-2 font-normal text-muted">Closed</span>}
              </h3>
              {list.length === 0 ? (
                <p className="px-4 py-3 text-sm text-muted">{closed || d < now.startOf("day") ? "No bookings." : "Free all day."}</p>
              ) : (
                <ul className="divide-y divide-line">
                  {list.map((a) => {
                    const staff = findStaff(settings, a.staffId);
                    return (
                      <li key={a.id} className="flex gap-3 px-4 py-2.5 text-sm">
                        <span className="w-14 shrink-0 font-mono text-xs leading-5 text-muted">{DateTime.fromISO(a.start).setZone(zone).toFormat("h:mm a")}</span>
                        <span className="min-w-0">
                          <span className="block font-semibold">{a.customerName}</span>
                          <span className="flex items-center gap-1.5 text-muted">
                            {findService(settings, a.serviceId)?.name} ·
                            <span className="size-2 rounded-full" style={{ background: staff?.color }} aria-hidden="true" />
                            {staff?.name}
                          </span>
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </Card>
          );
        })}
      </div>
    </>
  );
}
