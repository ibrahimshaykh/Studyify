import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@clerk/nextjs/server", () => ({ auth: vi.fn() }));
vi.mock("@/lib/db", () => ({ connectDB: vi.fn().mockResolvedValue(undefined) }));

const findByIdMock = vi.fn();
vi.mock("@/models/quiz.model", () => ({ Quiz: { findById: (...args: unknown[]) => findByIdMock(...args) } }));

import { auth } from "@clerk/nextjs/server";
import { POST } from "./route";

function ctx(id: string) {
  return { params: Promise.resolve({ id }) };
}

function req(body: unknown) {
  return new Request("http://localhost", { method: "POST", body: JSON.stringify(body) });
}

function quizWith(mcqCount: number, saqCount: number, overrides: Record<string, unknown> = {}) {
  return {
    userId: "user_123",
    mcqs: Array.from({ length: mcqCount }, (_, i) => ({ question: `q${i}` })),
    saqs: Array.from({ length: saqCount }, (_, i) => ({ question: `s${i}` })),
    save: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

describe("POST /api/quizzes/[id]/remove", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(auth).mockResolvedValue({ userId: "user_123" } as never);
  });

  it("returns 401 when unauthenticated", async () => {
    vi.mocked(auth).mockResolvedValue({ userId: null } as never);
    const res = await POST(req({ kind: "mcq", count: 5 }), ctx("507f1f77bcf86cd799439011"));
    expect(res.status).toBe(401);
  });

  it("returns 400 for a malformed quiz id", async () => {
    const res = await POST(req({ kind: "mcq", count: 5 }), ctx("bad"));
    expect(res.status).toBe(400);
  });

  it("returns 400 for an invalid kind", async () => {
    const res = await POST(req({ kind: "essay", count: 5 }), ctx("507f1f77bcf86cd799439011"));
    expect(res.status).toBe(400);
  });

  it("returns 404 when the quiz doesn't exist", async () => {
    findByIdMock.mockResolvedValue(null);
    const res = await POST(req({ kind: "mcq", count: 5 }), ctx("507f1f77bcf86cd799439011"));
    expect(res.status).toBe(404);
  });

  it("returns 403 when owned by another user", async () => {
    findByIdMock.mockResolvedValue(quizWith(10, 5, { userId: "someone_else" }));
    const res = await POST(req({ kind: "mcq", count: 5 }), ctx("507f1f77bcf86cd799439011"));
    expect(res.status).toBe(403);
  });

  it("removes the last N questions of the requested kind and saves", async () => {
    const quiz = quizWith(10, 5);
    findByIdMock.mockResolvedValue(quiz);

    const res = await POST(req({ kind: "mcq", count: 3 }), ctx("507f1f77bcf86cd799439011"));

    expect(res.status).toBe(200);
    expect(quiz.mcqs).toHaveLength(7);
    expect(quiz.mcqs[quiz.mcqs.length - 1]).toEqual({ question: "q6" });
    expect(quiz.saqs).toHaveLength(5); // untouched
    expect(quiz.save).toHaveBeenCalled();
  });

  it("clamps removal to what exists (removing more than present empties the list)", async () => {
    const quiz = quizWith(2, 5);
    findByIdMock.mockResolvedValue(quiz);

    const res = await POST(req({ kind: "mcq", count: 50 }), ctx("507f1f77bcf86cd799439011"));

    expect(res.status).toBe(200);
    expect(quiz.mcqs).toHaveLength(0);
  });

  it("returns 400 when there is nothing of that kind left to remove", async () => {
    const quiz = quizWith(5, 0);
    findByIdMock.mockResolvedValue(quiz);

    const res = await POST(req({ kind: "saq", count: 5 }), ctx("507f1f77bcf86cd799439011"));

    expect(res.status).toBe(400);
    expect(quiz.save).not.toHaveBeenCalled();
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
