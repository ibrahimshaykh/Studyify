import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@clerk/nextjs/server", () => ({ auth: vi.fn() }));
vi.mock("@/lib/db", () => ({ connectDB: vi.fn().mockResolvedValue(undefined) }));

const getMostRecentActivityMock = vi.fn();
vi.mock("@/lib/dashboard/recent-activity", () => ({
  getMostRecentActivity: (...args: unknown[]) => getMostRecentActivityMock(...args),
}));

vi.mock("@/lib/analytics/aggregate", () => ({
  getNoteStats: vi.fn(),
  getConversationStats: vi.fn(),
  getSummaryStats: vi.fn(),
  getQuizStats: vi.fn(),
}));

import { auth } from "@clerk/nextjs/server";
import {
  getNoteStats,
  getConversationStats,
  getSummaryStats,
  getQuizStats,
} from "@/lib/analytics/aggregate";
import { GET } from "./route";

describe("GET /api/dashboard/summary", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(auth).mockResolvedValue({ userId: "user_123" } as never);
    getMostRecentActivityMock.mockResolvedValue({ kind: "chat", title: "Chat about X", href: "/chat" });
    vi.mocked(getNoteStats).mockResolvedValue({ count: 1, storageBytes: 100, daily: [], activeDays: ["2026-03-10"] });
    vi.mocked(getConversationStats).mockResolvedValue({ count: 1, messages: 2, daily: [], activeDays: ["2026-03-11"] });
    vi.mocked(getSummaryStats).mockResolvedValue({ count: 0, daily: [], activeDays: [] });
    vi.mocked(getQuizStats).mockResolvedValue({ count: 0, totalMcq: 0, totalSaq: 0, daily: [], activeDays: [] });
  });

  it("returns 401 when unauthenticated", async () => {
    vi.mocked(auth).mockResolvedValue({ userId: null } as never);
    const res = await GET();
    expect(res.status).toBe(401);
  });

  it("returns mostRecent and a computed streak", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    const body = await res.json();

    expect(body.mostRecent).toEqual({ kind: "chat", title: "Chat about X", href: "/chat" });
    expect(body.streak).toEqual({ current: expect.any(Number), longest: expect.any(Number) });
  });

  it("scopes getMostRecentActivity and every aggregate call to the authenticated user", async () => {
    await GET();
    expect(getMostRecentActivityMock).toHaveBeenCalledWith("user_123");
    expect(getNoteStats).toHaveBeenCalledWith("user_123");
    expect(getConversationStats).toHaveBeenCalledWith("user_123");
    expect(getSummaryStats).toHaveBeenCalledWith("user_123");
    expect(getQuizStats).toHaveBeenCalledWith("user_123");
  });

  it("returns mostRecent: null when the user has no activity", async () => {
    getMostRecentActivityMock.mockResolvedValue(null);
    const res = await GET();
    const body = await res.json();
    expect(body.mostRecent).toBeNull();
  });
});
