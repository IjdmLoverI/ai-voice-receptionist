import { describe, expect, it } from "vitest";
import { RateLimiter, clientKey, resetDue } from "@/server/rate-limit";

describe("RateLimiter", () => {
  it("blocks a key over its limit and lets it back in after the window", () => {
    const limiter = new RateLimiter(2, 1000);
    expect(limiter.allow("a", 0)).toBe(true);
    expect(limiter.allow("a", 10)).toBe(true);
    expect(limiter.allow("a", 20)).toBe(false);
    expect(limiter.allow("b", 20)).toBe(true);
    expect(limiter.allow("a", 1001)).toBe(true);
  });

  it("uses the first forwarded address as the key", () => {
    const request = new Request("http://x/", { headers: { "x-forwarded-for": "203.0.113.5, 10.0.0.1" } });
    expect(clientKey(request)).toBe("203.0.113.5");
    expect(clientKey(new Request("http://x/"))).toBe("local");
  });
});

describe("resetDue", () => {
  const now = new Date("2026-12-22T12:00:00Z");
  it("is off when hours is 0 or the data was never seeded", () => {
    expect(resetDue("2026-12-01T00:00:00Z", now, 0)).toBe(false);
    expect(resetDue(undefined, now, 24)).toBe(false);
  });
  it("is due once the data is older than the interval", () => {
    expect(resetDue("2026-12-21T13:00:00Z", now, 24)).toBe(false);
    expect(resetDue("2026-12-21T12:00:00Z", now, 24)).toBe(true);
  });
});
