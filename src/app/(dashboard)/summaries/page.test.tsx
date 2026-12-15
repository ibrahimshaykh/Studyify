import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { clearCache } from "@/lib/client-cache";
import SummariesPage from "./page";

const NOTE = "507f1f77bcf86cd799439011";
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
      if (url === "/api/notes") return Response.json({ notes: [{ _id: NOTE, title: "Biology", status: "ready" }] });
      if (url === "/api/summaries") return Response.json({ summaries: [] });
      if (url === `/api/notes/${NOTE}/summary`) return Response.json(allowanceBody, { status: 429 });
      return new Response("not found", { status: 404 });
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

describe("Summaries page: daily allowance", () => {
  it("a 429 ALLOWANCE_REACHED shows the allowance notice (not raw error text)", async () => {
    render(<SummariesPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Biology" }));
    const text = await screen.findByText(/^You've used today's allowance for Qwen \(fast responses\)\. It resets at /);
    const notice = text.closest("[role=status]") as HTMLElement;
    expect(notice).not.toBeNull();
    expect(screen.queryByText("Could not generate summary.")).not.toBeInTheDocument();
  });
});
