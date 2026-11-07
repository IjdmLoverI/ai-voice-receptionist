import type { Turn } from "@/core/domain/types";
import { formatMs } from "@/lib/format";

export function LatencyChips({ latency }: { latency: NonNullable<Turn["latency"]> }) {
  const parts: [string, number | undefined][] = [
    ["understand", latency.understandMs],
    ["tools", latency.toolsMs],
    ["server", latency.totalMs],
    ["round trip", latency.roundTripMs],
    ["speech end → text", latency.sttMs],
    ["first audio", latency.ttsStartMs],
  ];
  return (
    <p className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 font-mono text-[11px] text-muted">
      {parts
        .filter(([, v]) => v !== undefined)
        .map(([label, v]) => (
          <span key={label}>
            {label} {formatMs(v)}
          </span>
        ))}
    </p>
  );
}

export function TranscriptBubble({ turn, pending, offset }: { turn: Turn; pending?: boolean; offset?: string }) {
  const agent = turn.role === "agent";
  return (
    <div className={`flex ${agent ? "justify-start" : "justify-end"}`} data-role={turn.role}>
      <div className={`max-w-[85%] sm:max-w-[75%] ${agent ? "" : "text-right"}`}>
        <p className="mb-1 flex items-center gap-2 text-[11px] font-medium tracking-wide text-muted uppercase">
          {agent ? "Fern (AI)" : "Caller"}
          {offset && <span className="font-mono normal-case">{offset}</span>}
          {turn.interrupted && <span className="rounded bg-amber-soft px-1.5 py-px font-semibold text-amber normal-case">interrupted</span>}
        </p>
        <div
          className={`inline-block rounded-2xl px-4 py-2.5 text-left text-sm leading-relaxed ${
            agent ? "rounded-bl-md bg-sunken text-ink" : "rounded-br-md bg-copper-soft text-ink"
          } ${pending ? "opacity-60" : ""}`}
        >
          {turn.interrupted && turn.heardText !== undefined ? (
            <>
              <span>{turn.heardText}</span>
              <span className="text-muted line-through decoration-muted/60">{turn.text.slice(turn.heardText.length)}</span>
            </>
          ) : (
            turn.text
          )}
        </div>
        {agent && turn.latency && <LatencyChips latency={turn.latency} />}
      </div>
    </div>
  );
}
