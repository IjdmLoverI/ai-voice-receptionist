/** A small in-memory limiter for the public demo: `limit` requests per `windowMs` for each key. */
export class RateLimiter {
  private readonly hits = new Map<string, number[]>();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
  ) {}

  /** True when the request may go on; false when the key is over its limit. */
  allow(key: string, now = Date.now()): boolean {
    const recent = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
    if (recent.length >= this.limit) {
      this.hits.set(key, recent);
      return false;
    }
    recent.push(now);
    this.hits.set(key, recent);
    if (this.hits.size > 5000) this.prune(now);
    return true;
  }

  private prune(now: number): void {
    for (const [key, times] of this.hits) {
      if (times.every((t) => now - t >= this.windowMs)) this.hits.delete(key);
    }
  }
}

/** The client address as the reverse proxy reports it, or one shared bucket when there is none. */
export function clientKey(request: Request): string {
  return request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
}

/** Whether the demo data is older than `hours` and should be rebuilt. `hours` unset or 0 means never. */
export function resetDue(seededAt: string | undefined, now: Date, hours: number): boolean {
  if (!(hours > 0) || !seededAt) return false;
  const seeded = Date.parse(seededAt);
  return Number.isFinite(seeded) && now.getTime() - seeded >= hours * 3_600_000;
}
