import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
import { clearCache } from "@/lib/client-cache";
import AnalyticsPage from "./page";

// The activity chart isn't under test (recharts needs layout APIs jsdom lacks).
vi.mock("@/components/analytics/activity-chart", () => ({ ActivityChart: () => null }));

const ANALYTICS = {
  totals: { notes: 1, conversations: 1, messages: 2, summaries: 0, quizzes: 0, questions: 0, chunks: 3, storageBytes: 10 },
  activity: [],
  streak: { current: 0, longest: 0, activeDays: 0 },
  quizPerformance: { attemptsCount: 0, averageScorePct: 0, bestScorePct: 0 },
};
const allowanceBody = {
  error: {
    code: "ALLOWANCE_REACHED",
    message: "You've used today's allowance for Qwen (fast responses).",
    modelId: "qwen-3.8-27b",
    modelLabel: "Qwen (fast responses)",
    used: 50_000,
    allowance: 50_000,
    resetAt: new Date(Date.now() + 3 * 3_600_000).toISOString(),
    retryAfterSeconds: 10_800,
  },
};

beforeEach(() => {
  clearCache();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url === "/api/analytics") return Response.json(ANALYTICS);
      if (url === "/api/analytics/insights") return Response.json(allowanceBody, { status: 429 });
      return new Response("not found", { status: 404 });
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

describe("Analytics page: daily allowance", () => {
  it("a 429 ALLOWANCE_REACHED on insights shows the allowance notice in the study coach card", async () => {
    render(<AnalyticsPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Get insights" }));
    const text = await screen.findByText(/^You've used today's allowance for Qwen \(fast responses\)\. It resets at /);
    const notice = text.closest("[role=status]") as HTMLElement;
    expect(notice).not.toBeNull();
    const card = screen.getByRole("heading", { name: "Study coach" }).parentElement!.parentElement!;
    expect(within(card).getByRole("status")).toBe(notice);
  });
});
