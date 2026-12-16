import { describe, expect, it } from "vitest";
import { demoBusinessSettings } from "@/core/demo/business";
import { parseSettings } from "@/core/domain/settings-schema";

describe("settings validation", () => {
  it("accepts the demo settings and normalises phone numbers", () => {
    const s = demoBusinessSettings();
    s.business.transferNumber = "(503) 555-0101";
    const result = parseSettings(s);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.settings.business.transferNumber).toBe("+15035550101");
  });

  it.each([
    ["an incomplete phone number", (s: ReturnType<typeof demoBusinessSettings>) => void (s.business.phone = "555-01")],
    ["an unknown time zone", (s: ReturnType<typeof demoBusinessSettings>) => void (s.business.timeZone = "Mars/Olympus")],
    ["closing before opening", (s: ReturnType<typeof demoBusinessSettings>) => void (s.hours.tue = [{ open: "18:00", close: "09:00" }])],
    ["a zero-length service", (s: ReturnType<typeof demoBusinessSettings>) => void (s.services[0]!.durationMin = 0)],
    ["duplicate service ids", (s: ReturnType<typeof demoBusinessSettings>) => void (s.services[1]!.id = s.services[0]!.id)],
    ["an empty greeting", (s: ReturnType<typeof demoBusinessSettings>) => void (s.greeting = "")],
  ])("rejects %s", (_label, mutate) => {
    const s = demoBusinessSettings();
    mutate(s);
    expect(parseSettings(s).ok).toBe(false);
  });

  it("drops staff links to removed services", () => {
    const s = demoBusinessSettings();
    s.services = s.services.filter((x) => x.id !== "beard");
    const result = parseSettings(s);
    expect(result.ok && result.settings.staff.every((m) => !m.serviceIds.includes("beard"))).toBe(true);
  });
});
