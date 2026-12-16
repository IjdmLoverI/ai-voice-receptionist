import { describe, expect, it } from "vitest";
import { parseDateTime } from "@/core/nlu/datetime";
import { extractName, extractOrdinal, extractPhone, matchService, matchStaff } from "@/core/nlu/entities";
import { understand } from "@/core/nlu/intents";
import { normalizeUtterance } from "@/core/nlu/normalize";
import { at, settings } from "./helpers";

// Saturday, November 7, 2026, 10:00 in Portland.
const NOW = at("2026-11-07T10:00");
const hm = (h: number, m = 0) => h * 60 + m;

describe("normalizeUtterance", () => {
  it.each([
    ["Three thirty P.M.", "3 30 pm"],
    ["at four o'clock", "at 4"],
    ["twenty-five past", "25 past"],
    ["three oh five", "3 05"],
    ["Someone, anyone!", "someone anyone"],
  ])("%s -> %s", (input, expected) => {
    expect(normalizeUtterance(input)).toBe(expected);
  });
});

describe("parseDateTime", () => {
  it.each<[string, Record<string, unknown>]>([
    ["next Tuesday at 3", { date: "2026-11-10", time: hm(15), explicitMeridiem: false }],
    ["next tuesday at 3pm", { date: "2026-11-10", time: hm(15), explicitMeridiem: true }],
    ["tomorrow at 10:30 am", { date: "2026-11-08", time: hm(10, 30) }],
    ["this Friday morning", { date: "2026-11-13", partOfDay: "morning" }],
    ["friday", { date: "2026-11-13" }],
    ["saturday", { date: "2026-11-07" }],
    ["next saturday", { date: "2026-11-14" }],
    ["tuesday after next", { date: "2026-11-17" }],
    ["on the 14th", { date: "2026-11-14" }],
    ["the 3rd", { date: "2026-12-03" }],
    ["November 20th at half past two", { date: "2026-11-20", time: hm(14, 30) }],
    ["the twenty-first of november", { date: "2026-11-21" }],
    ["december 1st at noon", { date: "2026-12-01", time: hm(12) }],
    ["january 5", { date: "2027-01-05" }],
    ["11/24 at 4:15", { date: "2026-11-24", time: hm(16, 15) }],
    ["2026-12-02 at 09:45", { date: "2026-12-02", time: hm(9, 45) }],
    ["in 3 days", { date: "2026-11-10" }],
    ["day after tomorrow at 9", { date: "2026-11-09", time: hm(9) }],
    ["quarter to five tomorrow", { date: "2026-11-08", time: hm(16, 45) }],
    ["three thirty p.m. on tuesday", { date: "2026-11-10", time: hm(15, 30), explicitMeridiem: true }],
    ["10 in the morning on friday", { date: "2026-11-13", time: hm(10) }],
    ["after 4 on wednesday", { date: "2026-11-11", earliestMin: hm(16) }],
    ["before noon thursday", { date: "2026-11-12", latestMin: hm(12) - 1 }],
    ["tonight", { date: "2026-11-07", partOfDay: "evening" }],
    ["next week", { dateRange: { from: "2026-11-09", to: "2026-11-15" } }],
    ["this weekend", { dateRange: { from: "2026-11-07", to: "2026-11-08" } }],
    ["whatever is the first available", { firstAvailable: true }],
  ])("%s", (text, expected) => {
    expect(parseDateTime(text, NOW)).toMatchObject(expected);
  });

  it("reads a bare number as a time only when a time is expected", () => {
    expect(parseDateTime("4", NOW).time).toBeUndefined();
    expect(parseDateTime("4", NOW, { expectTime: true }).time).toBe(hm(16));
    expect(parseDateTime("how about 2", NOW).time).toBe(hm(14));
  });

  it("does not read phone numbers as times", () => {
    expect(parseDateTime("my number is 503 555 0142", NOW, { expectTime: true }).time).toBeUndefined();
  });
});

describe("intents", () => {
  const s = settings();
  it.each([
    ["I'd like to book a short haircut next Tuesday at 3", "book"],
    ["Can I get a haircut tomorrow?", "book"],
    ["Do you have anything Saturday morning for a beard trim?", "book"],
    ["I need to reschedule my appointment", "reschedule"],
    ["I can't make it on Friday, please cancel", "cancel"],
    ["What's your cancellation policy?", "faq"],
    ["What time do you close on Saturday?", "faq"],
    ["Are you open on Mondays?", "faq"],
    ["How much are highlights?", "faq"],
    ["Where can I park?", "faq"],
    ["Can I speak to a real person?", "transfer"],
    ["Could I talk to Maya please", "transfer"],
    ["Can I leave a message for Priya?", "message"],
    ["Please have someone call me back", "message"],
    ["That's all, thanks, bye", "goodbye"],
    ["Hello", "greeting"],
    ["purple monkey dishwasher", "unknown"],
  ])("%s -> %s", (text, intent) => {
    expect(understand(text, s, NOW).intent).toBe(intent);
  });

  it("collects every slot from one utterance", () => {
    const u = understand("Hi, this is Sam Rivera, a short haircut with Jordan next Tuesday at 3, my number is 503-555-0142", s, NOW);
    expect(u.intent).toBe("book");
    expect(u.service).toEqual({ serviceId: "short-cut" });
    expect(u.staff).toEqual({ staffId: "jordan" });
    expect(u.when).toMatchObject({ date: "2026-11-10", time: hm(15) });
    expect(u.name).toBe("Sam Rivera");
    expect(u.phone).toBe("+15035550142");
  });

  it("recognises yes and no", () => {
    expect(understand("Yes please", s, NOW, "confirm")).toMatchObject({ affirm: true, deny: false });
    expect(understand("That works for me", s, NOW, "confirm")).toMatchObject({ affirm: true });
    expect(understand("No, not that one", s, NOW, "confirm")).toMatchObject({ affirm: false, deny: true });
  });
});

describe("entities", () => {
  const s = settings();
  it.each<[string, boolean, string | undefined]>([
    ["My name is Sam Rivera", false, "Sam Rivera"],
    ["this is dana whitfield calling", false, "Dana Whitfield"],
    ["I'm looking for a haircut", false, undefined],
    ["I'm thinking Tuesday", false, undefined],
    ["sam rivera", true, "Sam Rivera"],
    ["It's Ava", true, "Ava"],
    ["O'Neil-Park", true, "O'Neil-Park"],
  ])("name in %s", (text, expectName, expected) => {
    expect(extractName(text, expectName)).toBe(expected);
  });

  it.each<[string, boolean, string | undefined]>([
    ["my number is (503) 555-0142", false, "+15035550142"],
    ["1 503 555 0142", false, "+15035550142"],
    ["five oh three five five five oh one four two", true, "+15035550142"],
    ["+44 20 7946 0958", false, "+442079460958"],
    ["call me at 555 0142", false, undefined],
  ])("phone in %s", (text, spoken, expected) => {
    expect(extractPhone(text, spoken)).toBe(expected);
  });

  it.each<[string, number | undefined]>([
    ["the second one", 2],
    ["the first option please", 1],
    ["the last one", -1],
    ["the earlier one", 1],
    ["first available", undefined],
  ])("ordinal in %s", (text, expected) => {
    expect(extractOrdinal(text)).toBe(expected);
  });

  it("matches services by the longest alias and flags generic cuts", () => {
    expect(matchService("a beard trim", s)).toEqual({ serviceId: "beard" });
    expect(matchService("color and highlights", s)).toEqual({ serviceId: "highlights" });
    expect(matchService("just a trim", s)).toEqual({ ambiguous: ["cut-style", "short-cut", "kids-cut"] });
    expect(matchService("a manicure", s)).toBeUndefined();
  });

  it("matches staff names and no-preference answers", () => {
    expect(matchStaff("with priya if possible", s)).toEqual({ staffId: "priya" });
    expect(matchStaff("anyone is fine", s)).toEqual({ anyone: true });
  });
});
