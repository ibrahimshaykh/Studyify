import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@clerk/nextjs/server", () => ({ auth: vi.fn() }));
vi.mock("@/lib/db", () => ({ connectDB: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/lib/rate-limit", () => ({
  insightsRatelimit: { limit: vi.fn().mockResolvedValue({ success: true }) },
}));
vi.mock("@/lib/ai-providers", () => ({ chatComplete: vi.fn() }));
const meter = { reserve: vi.fn() };
// Today's fast-model usage; set to 50_000 to exhaust the allowance.
let fastUsed = 0;
vi.mock("@/lib/usage/usage", () => ({
  usageMeter: vi.fn(() => meter),
  studentTimeZone: vi.fn(async () => "UTC"),
  getUsage: vi.fn(async () => [
    { modelId: "qwen-3.8-27b", label: "Qwen (fast responses)", used: fastUsed, allowance: 50_000, resetAt: "2099-01-01T00:00:00.000Z" },
    { modelId: "gpt-oss-120b", label: "GPT (deeper analysis)", used: 0, allowance: 25_000, resetAt: "2099-01-01T00:00:00.000Z" },
  ]),
}));

vi.mock("@/lib/analytics/aggregate", () => ({
  getNoteStats: vi.fn(),
  getConversationStats: vi.fn(),
  getSummaryStats: vi.fn(),
  getQuizStats: vi.fn(),
}));

import { auth } from "@clerk/nextjs/server";
import { GENERATION_MODEL_ID } from "@/lib/ai/model-ids";
import { AllowanceExceededError } from "@/lib/usage/types";
import { chatComplete } from "@/lib/ai-providers";
import {
  getNoteStats,
  getConversationStats,
  getSummaryStats,
  getQuizStats,
} from "@/lib/analytics/aggregate";
import { GET } from "./route";

const EMPTY_STATS = { count: 0, daily: [], activeDays: [] };

describe("GET /api/analytics/insights", () => {
  beforeEach(() => {
    fastUsed = 0;
    vi.clearAllMocks();
    vi.mocked(auth).mockResolvedValue({ userId: "user_123" } as never);
  });

  it("returns 401 when unauthenticated", async () => {
    vi.mocked(auth).mockResolvedValue({ userId: null } as never);
    const res = await GET();
    expect(res.status).toBe(401);
  });

  it("returns a canned encouragement message when the user has no activity at all", async () => {
    vi.mocked(getNoteStats).mockResolvedValue({ ...EMPTY_STATS, storageBytes: 0 });
    vi.mocked(getConversationStats).mockResolvedValue({ ...EMPTY_STATS, messages: 0 });
    vi.mocked(getSummaryStats).mockResolvedValue(EMPTY_STATS);
    vi.mocked(getQuizStats).mockResolvedValue({ ...EMPTY_STATS, totalMcq: 0, totalSaq: 0 });

    const res = await GET();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.insights).toMatch(/just getting started/i);
    expect(chatComplete).not.toHaveBeenCalled();
  });

  it("calls chatComplete with a stats summary when the user has activity", async () => {
    vi.mocked(getNoteStats).mockResolvedValue({ count: 5, storageBytes: 1000, daily: [], activeDays: [] });
    vi.mocked(getConversationStats).mockResolvedValue({ count: 2, messages: 10, daily: [], activeDays: [] });
    vi.mocked(getSummaryStats).mockResolvedValue({ count: 1, daily: [], activeDays: [] });
    vi.mocked(getQuizStats).mockResolvedValue({
      count: 1,
      totalMcq: 10,
      totalSaq: 5,
      daily: [],
      activeDays: ["2026-03-10"],
    });
    vi.mocked(chatComplete).mockResolvedValue("Great work this week! - Keep it up.");

    const res = await GET();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.insights).toBe("Great work this week! - Keep it up.");
    expect(chatComplete).toHaveBeenCalledTimes(1);
    const [modelId, messages, options] = vi.mocked(chatComplete).mock.calls[0];
    expect(modelId).toBe(GENERATION_MODEL_ID);
    expect(messages[0].content).toContain("Notes uploaded: 5");
    expect(options?.system).toMatch(/study coach/i);
    const { usageMeter } = await import("@/lib/usage/usage");
    expect(usageMeter).toHaveBeenCalledWith("user_123", GENERATION_MODEL_ID, "UTC");
    expect(options?.meter).toBe(meter);
  });

  it("returns 429 when rate limited", async () => {
    const { insightsRatelimit } = await import("@/lib/rate-limit");
    vi.mocked(insightsRatelimit.limit).mockResolvedValueOnce({ success: false } as never);
    const res = await GET();
    expect(res.status).toBe(429);
  });

  it("returns 502 when the AI call fails", async () => {
    vi.mocked(getNoteStats).mockResolvedValue({ count: 5, storageBytes: 0, daily: [], activeDays: [] });
    vi.mocked(getConversationStats).mockResolvedValue({ count: 0, messages: 0, daily: [], activeDays: [] });
    vi.mocked(getSummaryStats).mockResolvedValue(EMPTY_STATS);
    vi.mocked(getQuizStats).mockResolvedValue({ ...EMPTY_STATS, totalMcq: 0, totalSaq: 0 });
    vi.mocked(chatComplete).mockRejectedValue(new Error("AI unavailable"));

    const res = await GET();
    expect(res.status).toBe(502);
  });

  it("blocks with 429 ALLOWANCE_REACHED before any provider call when the generation model's allowance is used up", async () => {
    fastUsed = 50_000;
    const res = await GET();
    expect(res.status).toBe(429);
    const body = await res.json();
    expect(body.error).toMatchObject({ code: "ALLOWANCE_REACHED", used: 50_000, allowance: 50_000, resetAt: "2099-01-01T00:00:00.000Z" });
    expect(body.error.message).toBe("You've used today's allowance for Qwen (fast responses).");
    expect(chatComplete).not.toHaveBeenCalled();
  });

  it("a reservation refused mid-way (parallel requests) is a 429 ALLOWANCE_REACHED, not a 502", async () => {
    vi.mocked(getNoteStats).mockResolvedValue({ count: 5, storageBytes: 1000, daily: [], activeDays: [] });
    vi.mocked(getConversationStats).mockResolvedValue({ count: 2, messages: 10, daily: [], activeDays: [] });
    vi.mocked(getSummaryStats).mockResolvedValue({ count: 1, daily: [], activeDays: [] });
    vi.mocked(getQuizStats).mockResolvedValue({ count: 1, totalMcq: 10, totalSaq: 5, daily: [], activeDays: [] });
    vi.mocked(chatComplete).mockRejectedValue(new Error("You've used today's allowance for Qwen (fast responses).", {
      cause: new AllowanceExceededError({ modelId: "qwen-3.8-27b", label: "Qwen (fast responses)", used: 48_000, allowance: 50_000, resetAt: "2099-01-01T00:00:00.000Z" }),
    }));
    const res = await GET();
    expect(res.status).toBe(429);
    expect((await res.json()).error).toMatchObject({ code: "ALLOWANCE_REACHED", used: 48_000, allowance: 50_000 });
  });
});
