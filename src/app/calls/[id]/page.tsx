import { ArrowLeft } from "lucide-react";
import { DateTime } from "luxon";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ToolEventItem } from "@/components/call/tool-timeline";
import { TranscriptBubble } from "@/components/call/transcript-bubble";
import { LatencyPanel } from "@/components/latency-panel";
import { Badge, Card, CardHeader, OutcomeBadge, SentimentTag } from "@/components/ui";
import { findService, findStaff } from "@/core/scheduling/engine";
import { callerLabel, CHANNEL_LABEL } from "@/lib/calls";
import { formatDayTime, formatDuration, formatOffset, formatTime } from "@/lib/format";
import { readDb } from "@/server/runtime";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Call transcript" };

const BRAIN = { demo: "Demo NLU", anthropic: "Claude", openai: "OpenAI" } as const;

export default async function CallDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const db = await readDb();
  const call = db.calls.find((c) => c.id === id);
  if (!call) notFound();
  const zone = db.settings.business.timeZone;
  const who = callerLabel(call);
  const appointments = db.appointments.filter((a) => call.appointmentIds.includes(a.id));

  return (
    <>
      <Link href="/calls" className="mb-4 inline-flex items-center gap-1.5 text-sm font-medium text-muted hover:text-ink">
        <ArrowLeft className="size-4" aria-hidden="true" /> Call log
      </Link>
      <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight sm:text-[28px]">{who.name}</h1>
          <p className="mt-1 text-sm text-muted">
            {CHANNEL_LABEL[call.channel]}
            {call.from ? ` · ${who.detail}` : ""} · {formatDayTime(call.startedAt, zone)} · {formatDuration(call.durationSec)}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <OutcomeBadge outcome={call.outcome} status={call.status} />
          <SentimentTag sentiment={call.sentiment} />
          <Badge tone="plum">{BRAIN[call.brain]}</Badge>
        </div>
      </div>

      <Card className="mb-6 p-5">
        <h2 className="text-xs font-medium tracking-wide text-muted uppercase">Summary</h2>
        <p className="mt-1.5 text-[15px] leading-relaxed">{call.summary ?? "The call is still in progress."}</p>
      </Card>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
        <Card>
          <CardHeader title="Transcript and tool timeline" aside={<span className="text-xs text-muted">{call.turns.length} turns</span>} />
          <ol className="space-y-5 px-4 py-5 sm:px-6" aria-label="Transcript">
            {call.turns.map((turn) => {
              const toolEvents = call.events.filter((e) => e.turnId === turn.id);
              return (
                <li key={turn.id} className="space-y-3">
                  {toolEvents.length > 0 && (
                    <ol className="ml-2 space-y-4 border-l-2 border-dashed border-plum/30 py-1 pl-4" aria-label="Tool calls for the next reply">
                      {toolEvents.map((e) => (
                        <ToolEventItem key={e.id} event={e} offset={formatOffset(call.startedAt, e.at)} />
                      ))}
                    </ol>
                  )}
                  <TranscriptBubble turn={turn} offset={formatOffset(call.startedAt, turn.at)} />
                </li>
              );
            })}
          </ol>
        </Card>

        <div className="space-y-6">
          <LatencyPanel turns={call.turns} />
          <Card>
            <CardHeader title="Bookings from this call" />
            {appointments.length === 0 ? (
              <p className="px-5 py-5 text-sm text-muted">No bookings were made or changed.</p>
            ) : (
              <ul className="divide-y divide-line">
                {appointments.map((a) => (
                  <li key={a.id} className="px-5 py-3.5 text-sm">
                    <p className="font-semibold">
                      {findService(db.settings, a.serviceId)?.name} · {a.customerName}
                    </p>
                    <p className="text-muted">
                      {formatDayTime(a.start, zone)}–{formatTime(a.end, zone)} with {findStaff(db.settings, a.staffId)?.name}
                    </p>
                    <p className="mt-1 flex flex-wrap items-center gap-2">
                      <Badge tone={a.status === "booked" ? "fern" : "amber"}>{a.status === "booked" ? "Booked" : "Cancelled"}</Badge>
                      <span className="font-mono text-xs text-muted">{a.code}</span>
                      {a.status === "booked" && (
                        <Link
                          href={`/bookings?week=${DateTime.fromISO(a.start).setZone(zone).toISODate()}`}
                          className="ml-auto text-xs font-medium text-copper underline-offset-4 hover:underline"
                        >
                          See it in the calendar
                        </Link>
                      )}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card className="p-5 text-sm">
            <h2 className="text-xs font-medium tracking-wide text-muted uppercase">Details</h2>
            <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
              <dt className="text-muted">Call id</dt>
              <dd className="truncate font-mono text-xs leading-5">{call.id}</dd>
              {call.providerCallId && (
                <>
                  <dt className="text-muted">Twilio SID</dt>
                  <dd className="truncate font-mono text-xs leading-5">{call.providerCallId}</dd>
                </>
              )}
              <dt className="text-muted">Status</dt>
              <dd className="capitalize">{call.status}</dd>
              {call.control && (
                <>
                  <dt className="text-muted">Ended by</dt>
                  <dd>
                    {call.control.action === "transfer" ? "Transfer" : "Agent"}: {call.control.reason}
                  </dd>
                </>
              )}
              <dt className="text-muted">Sentiment score</dt>
              <dd className="font-mono text-xs leading-5">{call.sentimentScore ?? "—"}</dd>
            </dl>
          </Card>
        </div>
      </div>
    </>
  );
}
