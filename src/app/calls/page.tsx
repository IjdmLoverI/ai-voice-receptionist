import { Globe, Phone, Radio } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Card, EmptyState, OutcomeBadge, PageHeader, SentimentTag } from "@/components/ui";
import type { CallOutcome, Channel } from "@/core/domain/types";
import { callerLabel, CHANNEL_LABEL } from "@/lib/calls";
import { formatDayTime, formatDuration } from "@/lib/format";
import { readDb } from "@/server/runtime";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Call log" };

const FILTERS: { value: CallOutcome | "all"; label: string }[] = [
  { value: "all", label: "All" },
  { value: "booked", label: "Booked" },
  { value: "rescheduled", label: "Rescheduled" },
  { value: "cancelled", label: "Cancelled" },
  { value: "message", label: "Messages" },
  { value: "transferred", label: "Transferred" },
  { value: "answered", label: "Answered" },
];

const CHANNEL_ICON: Record<Channel, typeof Globe> = { web: Globe, phone: Phone, simulated: Radio };

export default async function CallsPage({ searchParams }: { searchParams: Promise<{ outcome?: string }> }) {
  const { outcome = "all" } = await searchParams;
  const db = await readDb();
  const zone = db.settings.business.timeZone;
  const calls = db.calls.filter((c) => outcome === "all" || c.outcome === outcome);

  return (
    <>
      <PageHeader title="Call log" description="Every call the receptionist handled, with the outcome, sentiment and an automatic summary." />
      <nav aria-label="Filter by outcome" className="mb-4 flex flex-wrap gap-2">
        {FILTERS.map((f) => (
          <Link
            key={f.value}
            href={f.value === "all" ? "/calls" : `/calls?outcome=${f.value}`}
            aria-current={outcome === f.value ? "page" : undefined}
            className={`rounded-full border px-3 py-1 text-sm transition-colors ${
              outcome === f.value ? "border-ink bg-ink text-canvas" : "border-line bg-surface text-muted hover:text-ink"
            }`}
          >
            {f.label}
          </Link>
        ))}
      </nav>
      <Card>
        {calls.length === 0 ? (
          <EmptyState title="No calls here yet">
            <Link href="/call" className="font-medium text-copper underline-offset-4 hover:underline">
              Make a test call
            </Link>
          </EmptyState>
        ) : (
          <div>
            <table className="block w-full text-left text-sm xl:table">
              <caption className="sr-only">Calls, newest first</caption>
              <thead className="hidden border-b border-line text-xs tracking-wide text-muted uppercase xl:table-header-group">
                <tr>
                  <th scope="col" className="px-5 py-3 font-medium">
                    Caller
                  </th>
                  <th scope="col" className="px-3 py-3 font-medium">
                    When
                  </th>
                  <th scope="col" className="px-3 py-3 font-medium">
                    Duration
                  </th>
                  <th scope="col" className="px-3 py-3 font-medium">
                    Outcome
                  </th>
                  <th scope="col" className="px-3 py-3 font-medium">
                    Sentiment
                  </th>
                  <th scope="col" className="px-5 py-3 font-medium">
                    Summary
                  </th>
                </tr>
              </thead>
              <tbody className="block divide-y divide-line xl:table-row-group">
                {calls.map((call) => {
                  const who = callerLabel(call);
                  const Icon = CHANNEL_ICON[call.channel];
                  return (
                    <tr key={call.id} className="flex flex-wrap items-center gap-x-4 gap-y-1.5 px-5 py-3.5 align-top transition-colors hover:bg-sunken/60 xl:table-row xl:p-0">
                      <td className="basis-full xl:table-cell xl:px-5 xl:py-3.5">
                        <Link href={`/calls/${call.id}`} className="font-semibold underline-offset-4 hover:text-copper hover:underline">
                          {who.name}
                        </Link>
                        <p className="mt-0.5 flex items-center gap-1.5 text-xs text-muted">
                          <Icon className="size-3.5" aria-hidden="true" />
                          <span>{who.detail === who.name ? CHANNEL_LABEL[call.channel] : who.detail}</span>
                        </p>
                      </td>
                      <td className="whitespace-nowrap text-muted xl:table-cell xl:px-3 xl:py-3.5">{formatDayTime(call.startedAt, zone)}</td>
                      <td className="font-mono text-xs whitespace-nowrap xl:table-cell xl:px-3 xl:py-3.5">{formatDuration(call.durationSec)}</td>
                      <td className="xl:table-cell xl:px-3 xl:py-3.5">
                        <OutcomeBadge outcome={call.outcome} status={call.status} />
                      </td>
                      <td className="xl:table-cell xl:px-3 xl:py-3.5">
                        <SentimentTag sentiment={call.sentiment} />
                      </td>
                      <td className="basis-full text-muted xl:table-cell xl:max-w-md xl:px-5 xl:py-3.5">{call.summary ?? "Call in progress…"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
