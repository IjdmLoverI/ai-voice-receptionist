import { describe, expect, it } from "vitest";
import { demoBusinessSettings } from "@/core/demo/business";
import { seedDemoData } from "@/core/demo/seed";
import { MemoryStore, emptyDb } from "@/core/store/store";
import { at } from "./helpers";

// Every weekday as "now", so the scripts are checked against each weekly pattern.
const NOWS = ["2026-11-08T18:00", "2026-11-09T18:00", "2026-11-10T18:00", "2026-11-11T18:00", "2026-11-12T18:00", "2026-11-13T18:00", "2026-11-14T18:00"];

describe("demo seed", () => {
  it.each(NOWS)("replays every scripted call to its intended outcome (now %s)", async (nowIso) => {
    const store = new MemoryStore(emptyDb(demoBusinessSettings(), "2026-01-01T00:00:00Z"));
    await seedDemoData(store, at(nowIso));
    const db = await store.read((d) => d);
    const outcomes = db.calls.map((c) => c.outcome).sort();
    expect(outcomes).toEqual(
      ["answered", "booked", "booked", "booked", "booked", "cancelled", "message", "no-action", "rescheduled", "transferred"].sort(),
    );
    expect(db.calls.every((c) => c.status !== "active")).toBe(true);
    expect(db.calls.filter((c) => c.status === "abandoned")).toHaveLength(1);
    expect(db.outbox.length).toBeGreaterThanOrEqual(6);
    expect(db.appointments.filter((a) => a.status === "booked").length).toBeGreaterThanOrEqual(12);
    expect(db.meta.seededAt).toBeDefined();
  });
});
