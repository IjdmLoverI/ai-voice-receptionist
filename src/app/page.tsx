import { ArrowRight, PhoneCall } from "lucide-react";
import { DateTime } from "luxon";
import Link from "next/link";
import { Card, CardHeader, OutcomeBadge, PageHeader, SentimentTag, Stat, buttonClass } from "@/components/ui";
import { findService, findStaff } from "@/core/scheduling/engine";
import { agentLatencies, callerLabel } from "@/lib/calls";
import { formatDayTime, formatMs, percentile } from "@/lib/format";
import { readDb } from "@/server/runtime";

export const dynamic = "force-dynamic";

export default async function OverviewPage() {
  const db = await readDb();
  const zone = db.settings.business.timeZone;
  const now = DateTime.now().setZone(zone);
  const weekAgo = now.minus({ days: 7 }).toMillis();
  const recent = db.calls.filter((c) => Date.parse(c.startedAt) >= weekAgo);
  const finished = recent.filter((c) => c.status !== "active");
  const handled = finished.filter((c) => c.status !== "transferred" && c.status !== "abandoned");
  const booked = db.appointments.filter((a) => a.callId && Date.parse(a.createdAt) >= weekAgo).length;
  const latencies = recent.flatMap(agentLatencies);
  const upcoming = db.appointments
    .filter((a) => a.status === "booked" && Date.parse(a.start) >= now.toMillis())
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start))
    .slice(0, 6);
  const newMessages = db.messages.filter((m) => m.status === "new").length;

  return (
    <>
      <PageHeader
        title={`Good ${now.hour < 12 ? "morning" : now.hour < 18 ? "afternoon" : "evening"}, ${db.settings.business.name}`}
        description="Fern answers the phone, books and moves appointments, texts confirmations, takes messages and hands over to the front desk when needed."
        actions={
          <Link href="/call" className={buttonClass.primary}>
            <PhoneCall className="size-4" aria-hidden="true" />
            Try a call
          </Link>
        }
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Calls, last 7 days" value={String(recent.length)} hint={`${finished.filter((c) => c.status === "abandoned").length} hung up early`} />
        <Stat label="Booked by the AI" value={String(booked)} hint="New appointments made on calls" />
        <Stat
          label="Handled without staff"
          value={finished.length ? `${Math.round((handled.length / finished.length) * 100)}%` : "—"}
          hint={`${finished.filter((c) => c.status === "transferred").length} transferred to the front desk`}
        />
        <Stat label="Reply time, p50" value={formatMs(percentile(latencies, 50))} hint={`p95 ${formatMs(percentile(latencies, 95))} · server side`} />
      </div>

      <div className="mt-6 grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_400px]">
        <Card>
          <CardHeader
            title="Recent calls"
            aside={
              <Link href="/calls" className="inline-flex items-center gap-1 text-xs font-medium text-copper underline-offset-4 hover:underline">
                All calls <ArrowRight className="size-3.5" aria-hidden="true" />
              </Link>
            }
          />
          <ul className="divide-y divide-line">
            {db.calls.slice(0, 6).map((call) => (
              <li key={call.id} className="flex flex-col gap-1 px-5 py-3.5 sm:flex-row sm:items-start sm:gap-4">
                <div className="min-w-0 sm:w-44 sm:shrink-0">
                  <Link href={`/calls/${call.id}`} className="font-semibold underline-offset-4 hover:text-copper hover:underline">
                    {callerLabel(call).name}
                  </Link>
                  <p className="text-xs text-muted">{formatDayTime(call.startedAt, zone, now)}</p>
                </div>
                <p className="min-w-0 flex-1 text-sm text-muted">{call.summary ?? "In progress…"}</p>
                <div className="flex shrink-0 flex-wrap items-center gap-2 sm:flex-col sm:items-end">
                  <OutcomeBadge outcome={call.outcome} status={call.status} />
                  {call.status !== "active" && <SentimentTag sentiment={call.sentiment} />}
                </div>
              </li>
            ))}
          </ul>
        </Card>

        <div className="space-y-6">
          <Card>
            <CardHeader
              title="Coming up"
              aside={
                <Link href="/bookings" className="inline-flex items-center gap-1 text-xs font-medium text-copper underline-offset-4 hover:underline">
                  Calendar <ArrowRight className="size-3.5" aria-hidden="true" />
                </Link>
              }
            />
            <ul className="divide-y divide-line">
              {upcoming.map((a) => {
                const staff = findStaff(db.settings, a.staffId);
                return (
                  <li key={a.id} className="flex items-center gap-3 px-5 py-3 text-sm">
                    <span className="h-9 w-1 rounded-full" style={{ background: staff?.color }} aria-hidden="true" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-semibold">{a.customerName}</span>
                      <span className="block truncate text-muted">
                        {findService(db.settings, a.serviceId)?.name} with {staff?.name}
                      </span>
                    </span>
                    <span className="shrink-0 text-right font-mono text-xs text-muted">{formatDayTime(a.start, zone, now)}</span>
                  </li>
                );
              })}
            </ul>
          </Card>
          <Card className="p-5">
            <h2 className="text-sm font-semibold">Messages waiting</h2>
            <p className="mt-1 font-mono text-[28px] leading-none font-medium">{newMessages}</p>
            <Link href="/inbox" className="mt-3 inline-flex items-center gap-1 text-sm font-medium text-copper underline-offset-4 hover:underline">
              Open inbox <ArrowRight className="size-4" aria-hidden="true" />
            </Link>
          </Card>
        </div>
      </div>
    </>
  );
}
