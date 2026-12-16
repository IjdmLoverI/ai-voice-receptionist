import type { Turn } from "@/core/domain/types";
import { formatMs, percentile } from "@/lib/format";
import { Card, CardHeader } from "./ui";

/** Per-turn latency: server time split into understanding and tools, plus what the transport measured. */
export function LatencyPanel({ turns }: { turns: Turn[] }) {
  const replies = turns.filter((t, i) => t.role === "agent" && i > 0 && t.latency);
  const totals = replies.map((t) => t.latency!.totalMs + (t.latency!.ttsStartMs ?? 0));
  const max = Math.max(1, ...replies.map((t) => (t.latency!.roundTripMs ?? t.latency!.totalMs) + (t.latency!.ttsStartMs ?? 0)));
  const server = replies.map((t) => t.latency!.totalMs);

  return (
    <Card>
      <CardHeader title="Latency per turn" aside={<span className="text-xs text-muted">ms</span>} />
      {replies.length === 0 ? (
        <p className="px-5 py-5 text-sm text-muted">No replies yet.</p>
      ) : (
        <div className="px-5 py-4">
          <dl className="mb-4 grid grid-cols-3 gap-3 text-center">
            {[
              ["Server p50", percentile(server, 50)],
              ["Server p95", percentile(server, 95)],
              ["Reply + audio p50", percentile(totals, 50)],
            ].map(([label, value]) => (
              <div key={label as string} className="rounded-lg bg-sunken px-2 py-2">
                <dt className="text-[11px] text-muted">{label}</dt>
                <dd className="font-mono text-sm font-medium">{formatMs(value as number | undefined)}</dd>
              </div>
            ))}
          </dl>
          <table className="w-full text-xs">
            <caption className="sr-only">Latency for each agent reply</caption>
            <thead className="text-muted">
              <tr>
                <th scope="col" className="w-8 pb-1 text-left font-medium">
                  #
                </th>
                <th scope="col" className="pb-1 text-left font-medium">
                  Breakdown
                </th>
                <th scope="col" className="w-16 pb-1 text-right font-medium">
                  Server
                </th>
              </tr>
            </thead>
            <tbody>
              {replies.map((t, i) => {
                const l = t.latency!;
                const transport = Math.max(0, (l.roundTripMs ?? l.totalMs) - l.totalMs);
                const pct = (v: number) => `${Math.max(v > 0 ? 1.5 : 0, (v / max) * 100)}%`;
                const label = `understand ${formatMs(l.understandMs)}, tools ${formatMs(l.toolsMs)}${
                  l.roundTripMs !== undefined ? `, network ${formatMs(transport)}` : ""
                }${l.ttsStartMs !== undefined ? `, to first audio ${formatMs(l.ttsStartMs)}` : ""}`;
                return (
                  <tr key={t.id}>
                    <td className="py-1 font-mono text-muted">{i + 1}</td>
                    <td className="py-1">
                      <div className="flex h-3 overflow-hidden rounded-full bg-sunken" role="img" aria-label={label} title={label}>
                        <span className="bg-plum" style={{ width: pct(l.understandMs) }} />
                        <span className="bg-copper" style={{ width: pct(l.toolsMs) }} />
                        <span className="bg-muted/50" style={{ width: pct(transport) }} />
                        <span className="bg-fern" style={{ width: pct(l.ttsStartMs ?? 0) }} />
                      </div>
                    </td>
                    <td className="py-1 text-right font-mono">{formatMs(l.totalMs)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <ul className="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted">
            <li className="flex items-center gap-1">
              <span className="size-2 rounded-full bg-plum" aria-hidden="true" /> understand
            </li>
            <li className="flex items-center gap-1">
              <span className="size-2 rounded-full bg-copper" aria-hidden="true" /> tools
            </li>
            <li className="flex items-center gap-1">
              <span className="size-2 rounded-full bg-muted/50" aria-hidden="true" /> network
            </li>
            <li className="flex items-center gap-1">
              <span className="size-2 rounded-full bg-fern" aria-hidden="true" /> to first audio
            </li>
          </ul>
        </div>
      )}
    </Card>
  );
}
