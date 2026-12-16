import type { CallOutcome, CallStatus, Sentiment } from "@/core/domain/types";

export function PageHeader({ title, description, actions }: { title: string; description?: string; actions?: React.ReactNode }) {
  return (
    <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight sm:text-[28px]">{title}</h1>
        {description && <p className="mt-1 max-w-2xl text-sm text-muted">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export function Card({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <section className={`rounded-2xl border border-line bg-surface shadow-[var(--shadow-card)] ${className}`}>{children}</section>;
}

export function CardHeader({ title, aside, id }: { title: string; aside?: React.ReactNode; id?: string }) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-3.5">
      <h2 id={id} className="text-sm font-semibold">
        {title}
      </h2>
      {aside}
    </div>
  );
}

type Tone = "neutral" | "copper" | "fern" | "plum" | "amber" | "rose";

const TONES: Record<Tone, string> = {
  neutral: "bg-sunken text-ink",
  copper: "bg-copper-soft text-copper-strong",
  fern: "bg-fern-soft text-fern",
  plum: "bg-plum-soft text-plum",
  amber: "bg-amber-soft text-amber",
  rose: "bg-rose-soft text-rose",
};

export function Badge({ tone = "neutral", children }: { tone?: Tone; children: React.ReactNode }) {
  return <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap ${TONES[tone]}`}>{children}</span>;
}

const OUTCOME: Record<CallOutcome, { label: string; tone: Tone }> = {
  booked: { label: "Booked", tone: "fern" },
  rescheduled: { label: "Rescheduled", tone: "plum" },
  cancelled: { label: "Cancelled", tone: "amber" },
  message: { label: "Message", tone: "copper" },
  transferred: { label: "Transferred", tone: "rose" },
  answered: { label: "Answered", tone: "neutral" },
  "no-action": { label: "No action", tone: "neutral" },
};

export function OutcomeBadge({ outcome, status }: { outcome?: CallOutcome; status: CallStatus }) {
  if (status === "active") return <Badge tone="copper">In progress</Badge>;
  if (status === "abandoned") return <Badge>Hung up</Badge>;
  const o = OUTCOME[outcome ?? "no-action"];
  return <Badge tone={o.tone}>{o.label}</Badge>;
}

const SENTIMENT: Record<Sentiment, { label: string; className: string; symbol: string }> = {
  positive: { label: "Positive", className: "text-fern", symbol: "▲" },
  neutral: { label: "Neutral", className: "text-muted", symbol: "●" },
  negative: { label: "Negative", className: "text-rose", symbol: "▼" },
};

export function SentimentTag({ sentiment }: { sentiment?: Sentiment }) {
  if (!sentiment) return <span className="text-muted">—</span>;
  const s = SENTIMENT[sentiment];
  return (
    <span className={`inline-flex items-center gap-1 text-xs font-medium ${s.className}`}>
      <span aria-hidden="true" className="text-[10px]">
        {s.symbol}
      </span>
      {s.label}
    </span>
  );
}

export function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <Card className="p-5">
      <p className="text-xs font-medium tracking-wide text-muted uppercase">{label}</p>
      <p className="mt-2 font-mono text-[28px] leading-none font-medium tracking-tight">{value}</p>
      {hint && <p className="mt-2 text-xs text-muted">{hint}</p>}
    </Card>
  );
}

export function EmptyState({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="px-5 py-10 text-center">
      <p className="font-medium">{title}</p>
      {children && <div className="mt-1 text-sm text-muted">{children}</div>}
    </div>
  );
}

export const buttonClass = {
  primary:
    "inline-flex items-center justify-center gap-2 rounded-lg bg-copper px-4 py-2 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-copper-strong disabled:cursor-not-allowed disabled:opacity-50 dark:text-canvas",
  secondary:
    "inline-flex items-center justify-center gap-2 rounded-lg border border-line bg-surface px-4 py-2 text-sm font-semibold text-ink transition-colors hover:bg-sunken disabled:cursor-not-allowed disabled:opacity-50",
  ghost: "inline-flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-medium text-muted hover:bg-sunken hover:text-ink",
};
