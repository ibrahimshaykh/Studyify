import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("@clerk/nextjs/server", () => ({ auth: vi.fn() }));
vi.mock("@/lib/db", () => ({ connectDB: vi.fn().mockResolvedValue(undefined) }));

vi.mock("@/lib/analytics/aggregate", () => ({
  getNoteStats: vi.fn(),
  getConversationStats: vi.fn(),
  getSummaryStats: vi.fn(),
  getQuizStats: vi.fn(),
  getChunkStats: vi.fn(),
  getQuizPerformance: vi.fn(),
}));

import { auth } from "@clerk/nextjs/server";
import {
  getNoteStats,
  getConversationStats,
  getSummaryStats,
  getQuizStats,
  getChunkStats,
  getQuizPerformance,
} from "@/lib/analytics/aggregate";
import { GET } from "./route";

describe("GET /api/analytics", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // The mocked aggregate stats below use dates around 2026-03-10; pin the
    // clock there so `lastNDays`/`computeStreak` (which read the real clock)
    // treat that as "today", matching the convention in streak.test.ts.
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-03-10T12:00:00Z"));
    vi.mocked(auth).mockResolvedValue({ userId: "user_123" } as never);
    vi.mocked(getNoteStats).mockResolvedValue({
      count: 5,
      storageBytes: 1000,
      daily: [{ _id: "2026-03-10", count: 2 }],
      activeDays: ["2026-03-09", "2026-03-10"],
    });
    vi.mocked(getConversationStats).mockResolvedValue({
      count: 3,
      messages: 20,
      daily: [{ _id: "2026-03-10", count: 1 }],
      activeDays: ["2026-03-10"],
    });
    vi.mocked(getSummaryStats).mockResolvedValue({ count: 2, daily: [], activeDays: ["2026-03-08"] });
    vi.mocked(getQuizStats).mockResolvedValue({
      count: 1,
      totalMcq: 10,
      totalSaq: 5,
      daily: [],
      activeDays: ["2026-03-07"],
    });
    vi.mocked(getChunkStats).mockResolvedValue({ count: 200, indexedNotes: 4 });
    vi.mocked(getQuizPerformance).mockResolvedValue({ attemptsCount: 4, averageScorePct: 72, bestScorePct: 95 });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns 401 when unauthenticated", async () => {
    vi.mocked(auth).mockResolvedValue({ userId: null } as never);
    const res = await GET();
    expect(res.status).toBe(401);
  });

  it("assembles totals, activity, streak, and feature usage from the aggregated stats", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    const body = await res.json();

    expect(body.totals).toEqual({
      notes: 5,
      conversations: 3,
      messages: 20,
      summaries: 2,
      quizzes: 1,
      questions: 15,
      chunks: 200,
      storageBytes: 1000,
    });
    expect(body.activity).toHaveLength(14);
    expect(body.activity[body.activity.length - 1]).toEqual({
      date: "2026-03-10",
      notes: 2,
      conversations: 1,
      summaries: 0,
      quizzes: 0,
    });
    expect(body.streak.activeDays).toBeGreaterThan(0);
    expect(body.featureUsage).toEqual([
      { key: "notes", label: "Notes", value: 5 },
      { key: "chat", label: "AI chats", value: 3 },
      { key: "summaries", label: "Summaries", value: 2 },
      { key: "quizzes", label: "Quizzes", value: 1 },
    ]);
    expect(body.knowledge).toEqual({ chunks: 200, indexedNotes: 4 });
  });

  it("calls every aggregate function with the authenticated userId, scoping all stats", async () => {
    await GET();
    expect(getNoteStats).toHaveBeenCalledWith("user_123");
    expect(getConversationStats).toHaveBeenCalledWith("user_123");
    expect(getSummaryStats).toHaveBeenCalledWith("user_123");
    expect(getQuizStats).toHaveBeenCalledWith("user_123");
    expect(getChunkStats).toHaveBeenCalledWith("user_123");
  });

  it("includes quizPerformance from getQuizPerformance", async () => {
    const res = await GET();
    const body = await res.json();
    expect(body.quizPerformance).toEqual({ attemptsCount: 4, averageScorePct: 72, bestScorePct: 95 });
    expect(getQuizPerformance).toHaveBeenCalledWith("user_123");
  });
});
