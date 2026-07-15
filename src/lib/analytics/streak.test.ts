// src/lib/analytics/streak.test.ts
import { describe, it, expect, vi, afterEach } from "vitest";
import { dayKey, lastNDays, startOfWindow, computeStreak } from "./streak";

describe("dayKey", () => {
  it("formats a date as YYYY-MM-DD in UTC", () => {
    expect(dayKey(new Date("2026-03-05T23:30:00Z"))).toBe("2026-03-05");
  });

  it("accepts a date string", () => {
    expect(dayKey("2026-01-01T00:00:00.000Z")).toBe("2026-01-01");
  });
});

describe("lastNDays", () => {
  afterEach(() => vi.useRealTimers());

  it("returns n day-keys ending today, oldest first", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-03-10T12:00:00Z"));
    expect(lastNDays(3)).toEqual(["2026-03-08", "2026-03-09", "2026-03-10"]);
  });
});

describe("startOfWindow", () => {
  it("returns midnight UTC, (days-1) days before today", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-03-10T15:45:00Z"));
    const start = startOfWindow(3);
    expect(dayKey(start)).toBe("2026-03-08");
    expect(start.getUTCHours()).toBe(0);
    vi.useRealTimers();
  });
});

describe("computeStreak", () => {
  afterEach(() => vi.useRealTimers());

  it("returns all zeros for an empty set", () => {
    expect(computeStreak([])).toEqual({ current: 0, longest: 0, activeDays: 0 });
  });

  it("computes the longest run of consecutive days regardless of recency", () => {
    const result = computeStreak(["2026-01-01", "2026-01-02", "2026-01-03", "2026-01-10"]);
    expect(result.longest).toBe(3);
    expect(result.activeDays).toBe(4);
  });

  it("computes the current streak counting back from today", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-03-10T12:00:00Z"));
    const result = computeStreak(["2026-03-08", "2026-03-09", "2026-03-10"]);
    expect(result.current).toBe(3);
  });

  it("still counts a streak that ended yesterday (today not logged yet)", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-03-10T12:00:00Z"));
    const result = computeStreak(["2026-03-08", "2026-03-09"]);
    expect(result.current).toBe(2);
  });

  it("returns a current streak of 0 if the most recent activity was 2+ days ago", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-03-10T12:00:00Z"));
    const result = computeStreak(["2026-03-05"]);
    expect(result.current).toBe(0);
  });
});
