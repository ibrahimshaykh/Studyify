import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { clearCache } from "@/lib/client-cache";
import QuizzesPage from "./page";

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

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  clearCache();
  fetchMock = vi.fn(async (url: string) => {
    if (url === "/api/notes") return Response.json({ notes: [{ _id: NOTE, title: "Biology", status: "ready" }] });
    if (url === "/api/quizzes") return Response.json({ quizzes: [] });
    if (url === `/api/notes/${NOTE}/quiz/generate`) return Response.json(allowanceBody, { status: 429 });
    return new Response("not found", { status: 404 });
  });
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe("Quizzes page: daily allowance", () => {
  it("a 429 ALLOWANCE_REACHED shows the allowance notice (not raw error text)", async () => {
    render(<QuizzesPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Biology" }));
    const text = await screen.findByText(/^You've used today's allowance for Qwen \(fast responses\)\. It resets at /);
    const notice = text.closest("[role=status]") as HTMLElement;
    expect(notice).not.toBeNull();
    expect(screen.queryByText("Could not generate quiz.")).not.toBeInTheDocument();
  });
});
