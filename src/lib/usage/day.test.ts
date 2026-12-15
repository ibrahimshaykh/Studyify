import { describe, it, expect } from "vitest";
import { __formatterCacheSizeForTests, dayKeyOf, nextLocalMidnight, resolveTimeZone } from "./day";

const at = (iso: string) => Date.parse(iso);

describe("resolveTimeZone", () => {
  it("keeps a zone Intl supports, in its canonical spelling", () => {
    expect(resolveTimeZone("Asia/Karachi")).toBe("Asia/Karachi");
    expect(resolveTimeZone("America/New_York")).toBe("America/New_York");
    expect(resolveTimeZone("utc")).toBe("UTC");
  });

  it("the formatter cache is keyed by the canonical zone: case variants don't grow it", () => {
    resolveTimeZone("Asia/Karachi");
    const size = __formatterCacheSizeForTests();
    for (const variant of ["asia/karachi", "ASIA/KARACHI", "aSiA/kArAcHi", "Asia/KARACHI"]) {
      expect(resolveTimeZone(variant)).toBe("Asia/Karachi");
      dayKeyOf(Date.now(), resolveTimeZone(variant));
    }
    expect(__formatterCacheSizeForTests()).toBe(size);
  });

  it("anything else falls back to UTC", () => {
    expect(resolveTimeZone("Mars/Olympus_Mons")).toBe("UTC");
    expect(resolveTimeZone("")).toBe("UTC");
    expect(resolveTimeZone(undefined)).toBe("UTC");
    expect(resolveTimeZone(42)).toBe("UTC");
    expect(resolveTimeZone("x".repeat(65))).toBe("UTC");
  });
});

describe("dayKeyOf", () => {
  it("is the calendar day in the zone, not UTC's", () => {
    const t = at("2026-12-14T20:30:00Z");
    expect(dayKeyOf(t, "UTC")).toBe("2026-12-14");
    expect(dayKeyOf(t, "Asia/Karachi")).toBe("2026-12-15"); // UTC+5 -> 01:30 next day
    expect(dayKeyOf(t, "America/Los_Angeles")).toBe("2026-12-14");
    expect(dayKeyOf(at("2026-12-14T03:00:00Z"), "America/Los_Angeles")).toBe("2026-12-13");
  });

  it("pads month and day", () => {
    expect(dayKeyOf(at("2026-03-05T12:00:00Z"), "UTC")).toBe("2026-03-05");
  });
});

describe("nextLocalMidnight", () => {
  it("UTC: the next 00:00Z", () => {
    expect(nextLocalMidnight(at("2026-12-14T15:00:00Z"), "UTC")).toBe("2026-12-15T00:00:00.000Z");
    expect(nextLocalMidnight(at("2026-12-14T00:00:00Z"), "UTC")).toBe("2026-12-15T00:00:00.000Z");
  });

  it("fixed offset zones: local midnight in UTC terms", () => {
    // Karachi is UTC+5: local midnight = 19:00Z the day before
    expect(nextLocalMidnight(at("2026-12-14T20:30:00Z"), "Asia/Karachi")).toBe("2026-12-15T19:00:00.000Z");
    // Kolkata is UTC+5:30
    expect(nextLocalMidnight(at("2026-12-14T10:00:00Z"), "Asia/Kolkata")).toBe("2026-12-14T18:30:00.000Z");
  });

  it("spring forward (US, 2026-03-08): the day is 23 hours long", () => {
    // 2026-03-07 12:00 PST -> next midnight is 2026-03-08 00:00 PST = 08:00Z
    expect(nextLocalMidnight(at("2026-03-07T20:00:00Z"), "America/Los_Angeles")).toBe("2026-03-08T08:00:00.000Z");
    // During the short day, the next midnight is 2026-03-09 00:00 PDT = 07:00Z
    expect(nextLocalMidnight(at("2026-03-08T12:00:00Z"), "America/Los_Angeles")).toBe("2026-03-09T07:00:00.000Z");
  });

  it("fall back (EU, 2026-10-25): the day is 25 hours long", () => {
    // 2026-10-25 in Berlin: 00:00 CEST = 22:00Z on the 24th; next midnight 2026-10-26 00:00 CET = 23:00Z on the 25th
    expect(nextLocalMidnight(at("2026-10-25T05:00:00Z"), "Europe/Berlin")).toBe("2026-10-25T23:00:00.000Z");
  });

  it("a zone whose DST starts at midnight: the day starts at 01:00 (midnight is skipped)", () => {
    // America/Santiago springs forward on 2026-09-06: 00:00 -04 becomes 01:00 -03 (= 04:00Z)
    const reset = nextLocalMidnight(at("2026-09-05T15:00:00Z"), "America/Santiago");
    expect(reset).toBe("2026-09-06T04:00:00.000Z");
    expect(dayKeyOf(Date.parse(reset), "America/Santiago")).toBe("2026-09-06");
    expect(dayKeyOf(Date.parse(reset) - 1, "America/Santiago")).toBe("2026-09-05");
  });

  it("the reset is always the first instant of the next local day", () => {
    for (const tz of ["UTC", "Asia/Karachi", "America/New_York", "Australia/Lord_Howe", "Pacific/Chatham"]) {
      const now = at("2026-12-14T09:17:00Z");
      const reset = Date.parse(nextLocalMidnight(now, tz));
      expect(reset).toBeGreaterThan(now);
      expect(dayKeyOf(reset, tz)).not.toBe(dayKeyOf(now, tz));
      expect(dayKeyOf(reset - 1, tz)).toBe(dayKeyOf(now, tz));
    }
  });
});
