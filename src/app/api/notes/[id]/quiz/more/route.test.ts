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


const findByIdNoteMock = vi.fn();
vi.mock("@/models/note.model", () => ({ Note: { findById: (...args: unknown[]) => findByIdNoteMock(...args) } }));

const findOneQuizMock = vi.fn();
vi.mock("@/models/quiz.model", () => ({ Quiz: { findOne: (...args: unknown[]) => findOneQuizMock(...args) } }));

import { auth } from "@clerk/nextjs/server";
import { GENERATION_MODEL_ID } from "@/lib/ai/model-ids";
import { AllowanceExceededError } from "@/lib/usage/types";
import { generateQuestions } from "@/lib/quizzes/generate";
import { POST } from "./route";

function ctx(id: string) {
  return { params: Promise.resolve({ id }) };
}
function req(body: unknown) {
  return new Request("http://localhost", { method: "POST", body: JSON.stringify(body) });
}

describe("POST /api/notes/[id]/quiz/more", () => {
  beforeEach(() => {
    fastUsed = 0;
    vi.clearAllMocks();
    vi.mocked(auth).mockResolvedValue({ userId: "user_123" } as never);
  });

  it("returns 400 for an invalid kind", async () => {
    const res = await POST(req({ kind: "bogus" }), ctx("507f1f77bcf86cd799439011"));
    expect(res.status).toBe(400);
  });

  it("returns 404 when no quiz exists yet for this note", async () => {
    findByIdNoteMock.mockResolvedValue({ userId: "user_123", status: "ready", extractedText: "text" });
    findOneQuizMock.mockResolvedValue(null);
    const res = await POST(req({ kind: "mcq" }), ctx("507f1f77bcf86cd799439011"));
    expect(res.status).toBe(404);
  });

  it("returns 400 when the quiz is already at the cap for that kind", async () => {
    findByIdNoteMock.mockResolvedValue({ userId: "user_123", status: "ready", extractedText: "text" });
    findOneQuizMock.mockResolvedValue({ mcqs: new Array(300).fill({ question: "q" }), saqs: [] });
    const res = await POST(req({ kind: "mcq" }), ctx("507f1f77bcf86cd799439011"));
    expect(res.status).toBe(400);
  });

  it("appends new questions and saves on success", async () => {
    const saveMock = vi.fn().mockResolvedValue(undefined);
    findByIdNoteMock.mockResolvedValue({ userId: "user_123", status: "ready", extractedText: "text" });
    findOneQuizMock.mockResolvedValue({ mcqs: [{ question: "existing?" }], saqs: [], truncated: false, save: saveMock });
    vi.mocked(generateQuestions).mockResolvedValue([{ question: "new?", options: ["A", "B"], correctIndex: 0, explanation: "" }]);

    const res = await POST(req({ kind: "mcq", count: 5 }), ctx("507f1f77bcf86cd799439011"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.added).toBe(1);
    expect(saveMock).toHaveBeenCalled();
    expect(vi.mocked(generateQuestions).mock.calls[0][0].model).toBe(GENERATION_MODEL_ID);
    const { usageMeter } = await import("@/lib/usage/usage");
    expect(usageMeter).toHaveBeenCalledWith("user_123", GENERATION_MODEL_ID, "UTC");
    expect(vi.mocked(generateQuestions).mock.calls[0][0].meter).toBe(meter);
  });

  it("blocks with 429 ALLOWANCE_REACHED before any provider call when the generation model's allowance is used up", async () => {
    fastUsed = 50_000;
    const res = await POST(req({ kind: "mcq", count: 5 }), ctx("507f1f77bcf86cd799439011"));
    expect(res.status).toBe(429);
    const body = await res.json();
    expect(body.error).toMatchObject({ code: "ALLOWANCE_REACHED", used: 50_000, allowance: 50_000, resetAt: "2099-01-01T00:00:00.000Z" });
    expect(body.error.message).toBe("You've used today's allowance for Qwen (fast responses).");
    expect(generateQuestions).not.toHaveBeenCalled();
  });

  it("a reservation refused mid-way (parallel requests) is a 429 ALLOWANCE_REACHED, not a 502", async () => {
    findByIdNoteMock.mockResolvedValue({ userId: "user_123", status: "ready", extractedText: "text" });
    findOneQuizMock.mockResolvedValue({ mcqs: [{ question: "existing?" }], saqs: [], truncated: false, save: vi.fn() });
    vi.mocked(generateQuestions).mockRejectedValue(new Error("You've used today's allowance for Qwen (fast responses).", {
      cause: new AllowanceExceededError({ modelId: "qwen-3.8-27b", label: "Qwen (fast responses)", used: 48_000, allowance: 50_000, resetAt: "2099-01-01T00:00:00.000Z" }),
    }));
    const res = await POST(req({ kind: "mcq", count: 5 }), ctx("507f1f77bcf86cd799439011"));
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
