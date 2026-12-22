import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@clerk/nextjs/server", () => ({ auth: vi.fn() }));
vi.mock("@/lib/db", () => ({ connectDB: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/lib/rate-limit", () => ({
  quizzesRatelimit: { limit: vi.fn().mockResolvedValue({ success: true }) },
}));
vi.mock("@/lib/quizzes/generate", () => ({ generateQuestions: vi.fn() }));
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


const findByIdMock = vi.fn();
vi.mock("@/models/note.model", () => ({ Note: { findById: (...args: unknown[]) => findByIdMock(...args) } }));

const findOneAndUpdateMock = vi.fn();
vi.mock("@/models/quiz.model", () => ({
  Quiz: { findOneAndUpdate: (...args: unknown[]) => findOneAndUpdateMock(...args) },
}));

import { GENERATION_MODEL_ID } from "@/lib/ai/model-ids";
import { AllowanceExceededError } from "@/lib/usage/types";
import { auth } from "@clerk/nextjs/server";
import { generateQuestions } from "@/lib/quizzes/generate";
import { POST } from "./route";

function ctx(id: string) {
  return { params: Promise.resolve({ id }) };
}

function req(body: unknown) {
  return new Request("http://localhost", { method: "POST", body: JSON.stringify(body) });
}

describe("POST /api/notes/[id]/quiz/generate", () => {
  beforeEach(() => {
    fastUsed = 0;
    vi.clearAllMocks();
    vi.mocked(auth).mockResolvedValue({ userId: "user_123" } as never);
  });

  it("returns 401 when unauthenticated", async () => {
    vi.mocked(auth).mockResolvedValue({ userId: null } as never);
    const res = await POST(req({ types: ["mcq"] }), ctx("507f1f77bcf86cd799439011"));
    expect(res.status).toBe(401);
  });

  it("returns 400 for a malformed note id", async () => {
    const res = await POST(req({ types: ["mcq"] }), ctx("bad-id"));
    expect(res.status).toBe(400);
  });

  it("returns 400 when neither mcq nor saq is requested", async () => {
    const res = await POST(req({ types: [] }), ctx("507f1f77bcf86cd799439011"));
    expect(res.status).toBe(400);
  });

  it("returns 404 when the note doesn't exist", async () => {
    findByIdMock.mockResolvedValue(null);
    const res = await POST(req({ types: ["mcq"] }), ctx("507f1f77bcf86cd799439011"));
    expect(res.status).toBe(404);
  });

  it("returns 403 when the note belongs to another user", async () => {
    findByIdMock.mockResolvedValue({ userId: "someone_else" });
    const res = await POST(req({ types: ["mcq"] }), ctx("507f1f77bcf86cd799439011"));
    expect(res.status).toBe(403);
  });

  it("returns 422 when the note has no extractable text", async () => {
    findByIdMock.mockResolvedValue({ userId: "user_123", status: "ready", extractedText: "   " });
    const res = await POST(req({ types: ["mcq"] }), ctx("507f1f77bcf86cd799439011"));
    expect(res.status).toBe(422);
  });

  it("returns 502 when no questions could be generated at all", async () => {
    findByIdMock.mockResolvedValue({ userId: "user_123", status: "ready", extractedText: "Real content." });
    vi.mocked(generateQuestions).mockResolvedValue([]);
    const res = await POST(req({ types: ["mcq"] }), ctx("507f1f77bcf86cd799439011"));
    expect(res.status).toBe(502);
  });

  it("generates and upserts a quiz on success, with a shortfall notice if under target", async () => {
    // Long enough that the length-based question cap (1 MCQ per ~150 chars)
    // doesn't itself reduce the requested count below 5, so this test is
    // isolated to the shortfall-notice behavior it's meant to check.
    findByIdMock.mockResolvedValue({
      _id: "507f1f77bcf86cd799439011",
      userId: "user_123",
      title: "Lecture 1",
      status: "ready",
      extractedText: "Real content. ".repeat(60),
    });
    vi.mocked(generateQuestions).mockResolvedValue([
      { question: "Q1?", options: ["A", "B"], correctIndex: 0, explanation: "" },
    ]);
    findOneAndUpdateMock.mockResolvedValue({ mcqs: [{ question: "Q1?" }] });

    const res = await POST(req({ types: ["mcq"], mcqCount: 5 }), ctx("507f1f77bcf86cd799439011"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.notice).toMatch(/1 of 5/);
    // Regenerating must reset attempts: old scores belong to a different
    // question set and would skew the Analytics performance card.
    expect(findOneAndUpdateMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ attempts: [], aiModel: GENERATION_MODEL_ID }),
      expect.anything()
    );
    // The tokens count against the caller's own allowance for the model used.
    const { usageMeter } = await import("@/lib/usage/usage");
    expect(usageMeter).toHaveBeenCalledWith("user_123", GENERATION_MODEL_ID, "UTC");
    expect(vi.mocked(generateQuestions).mock.calls[0][0].meter).toBe(meter);
  });

  it("returns 429 when rate limited", async () => {
    const { quizzesRatelimit } = await import("@/lib/rate-limit");
    vi.mocked(quizzesRatelimit.limit).mockResolvedValueOnce({ success: false } as never);
    const res = await POST(req({ types: ["mcq"] }), ctx("507f1f77bcf86cd799439011"));
    expect(res.status).toBe(429);
  });

  it("blocks with 429 ALLOWANCE_REACHED before any provider call when the generation model's allowance is used up", async () => {
    fastUsed = 50_000;
    const res = await POST(req({ types: ["mcq", "saq"] }), ctx("507f1f77bcf86cd799439011"));
    expect(res.status).toBe(429);
    const body = await res.json();
    expect(body.error).toMatchObject({ code: "ALLOWANCE_REACHED", used: 50_000, allowance: 50_000, resetAt: "2099-01-01T00:00:00.000Z" });
    expect(body.error.message).toBe("You've used today's allowance for Qwen (fast responses).");
    expect(generateQuestions).not.toHaveBeenCalled();
  });

  it("a reservation refused mid-way (parallel requests) is a 429 ALLOWANCE_REACHED, not a 502", async () => {
    findByIdMock.mockResolvedValue({ userId: "user_123", status: "ready", extractedText: "Real content. ".repeat(60) });
    vi.mocked(generateQuestions).mockRejectedValue(new Error("You've used today's allowance for Qwen (fast responses).", {
      cause: new AllowanceExceededError({ modelId: "qwen-3.8-27b", label: "Qwen (fast responses)", used: 48_000, allowance: 50_000, resetAt: "2099-01-01T00:00:00.000Z" }),
    }));
    const res = await POST(req({ types: ["mcq"] }), ctx("507f1f77bcf86cd799439011"));
    expect(res.status).toBe(429);
    expect((await res.json()).error).toMatchObject({ code: "ALLOWANCE_REACHED", used: 48_000, allowance: 50_000 });
  });
});


// Production, 2026-12-20: a malformed JSON body made this route throw (bare 500, empty body).
describe("malformed JSON body", () => {
  it.each([["{not json"], ["null"]])("%s -> 400, never a 500", async (raw) => {
    vi.mocked(auth).mockResolvedValue({ userId: "user_123" } as never);
    const res = await POST(
      new Request("http://localhost", { method: "POST", headers: { "content-type": "application/json" }, body: raw }),
      ctx("507f1f77bcf86cd799439011"),
    );
    expect(res.status).toBe(400);
  });
});
