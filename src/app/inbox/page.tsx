import { MessageSquareText, Smartphone } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Badge, Card, EmptyState, PageHeader } from "@/components/ui";
import type { SmsKind } from "@/core/domain/types";
import { formatPhone } from "@/core/nlu/entities";
import { formatDayTime } from "@/lib/format";
import { readDb } from "@/server/runtime";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Inbox" };

const KIND: Record<SmsKind, string> = {
  confirmation: "Booking confirmation",
  reschedule: "Reschedule notice",
  cancellation: "Cancellation notice",
  "message-receipt": "Message receipt",
};

export default async function InboxPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { tab } = await searchParams;
  const active = tab === "outbox" ? "outbox" : "messages";
  const db = await readDb();
  const zone = db.settings.business.timeZone;
  const tabs = [
    { id: "messages", label: "Messages for the team", count: db.messages.filter((m) => m.status === "new").length, icon: MessageSquareText },
    { id: "outbox", label: "SMS outbox", count: db.outbox.length, icon: Smartphone },
  ] as const;

  return (
    <>
      <PageHeader title="Inbox" description="Messages the receptionist took for the team, and every text it sent. In demo mode texts stay in this outbox." />
      <nav aria-label="Inbox sections" className="mb-4 flex gap-1 rounded-xl border border-line bg-surface p-1 sm:inline-flex">
        {tabs.map((t) => (
          <Link
            key={t.id}
            href={`/inbox?tab=${t.id}`}
            aria-current={active === t.id ? "page" : undefined}
            className={`flex flex-1 items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition-colors sm:flex-none ${
              active === t.id ? "bg-ink text-canvas" : "text-muted hover:text-ink"
            }`}
          >
            <t.icon className="size-4" aria-hidden="true" />
            {t.label}
            <span className={`font-mono text-xs ${active === t.id ? "opacity-80" : ""}`}>{t.count}</span>
          </Link>
        ))}
      </nav>

      {active === "messages" ? (
        <Card>
          {db.messages.length === 0 ? (
            <EmptyState title="No messages yet" />
          ) : (
            <ul className="divide-y divide-line">
              {db.messages.map((m) => (
                <li key={m.id} className="px-5 py-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-semibold">{m.callerName}</p>
                    <span className="font-mono text-xs text-muted">{formatPhone(m.callerPhone)}</span>
                    {m.urgent && <Badge tone="rose">Urgent</Badge>}
                    <span className="ml-auto text-xs text-muted">{formatDayTime(m.createdAt, zone)}</span>
                  </div>
                  <p className="mt-1 text-sm">
                    <span className="text-muted">For {m.forWhom}: </span>
                    {m.body}
                  </p>
                  {m.callId && (
                    <Link href={`/calls/${m.callId}`} className="mt-1 inline-block text-xs font-medium text-copper underline-offset-4 hover:underline">
                      Open call
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>
      ) : (
        <Card>
          {db.outbox.length === 0 ? (
            <EmptyState title="No texts sent yet" />
          ) : (
            <ul className="divide-y divide-line" data-testid="outbox">
              {db.outbox.map((sms) => (
                <li key={sms.id} className="grid gap-2 px-5 py-4 sm:grid-cols-[200px_minmax(0,1fr)]">
                  <div>
                    <p className="font-mono text-sm">{formatPhone(sms.to)}</p>
                    <p className="text-xs text-muted">{formatDayTime(sms.createdAt, zone)}</p>
                    <p className="mt-1 flex flex-wrap gap-1.5">
                      <Badge tone={sms.status === "sent" ? "fern" : sms.status === "failed" ? "rose" : "amber"}>
                        {sms.status === "demo" ? "Demo outbox" : sms.status === "sent" ? "Sent via Twilio" : "Failed"}
                      </Badge>
                    </p>
                  </div>
                  <div>
                    <p className="text-xs font-medium tracking-wide text-muted uppercase">{KIND[sms.kind]}</p>
                    <p className="mt-1 max-w-xl rounded-2xl rounded-tl-md bg-sunken px-4 py-2.5 text-sm">{sms.body}</p>
                    {sms.error && <p className="mt-1 text-xs text-rose">{sms.error}</p>}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}
    </>
  );
}
