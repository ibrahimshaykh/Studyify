import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@clerk/nextjs/server", () => ({ auth: vi.fn() }));
vi.mock("@/lib/db", () => ({ connectDB: vi.fn().mockResolvedValue(undefined) }));

const findByIdMock = vi.fn();
vi.mock("@/models/quiz.model", () => ({ Quiz: { findById: (...args: unknown[]) => findByIdMock(...args) } }));

import { auth } from "@clerk/nextjs/server";
import { DELETE, PATCH } from "./route";

function ctx(id: string) {
  return { params: Promise.resolve({ id }) };
}

describe("DELETE /api/quizzes/[id]", () => {
  beforeEach(() => {
    vi.mocked(auth).mockResolvedValue({ userId: "user_123" } as never);
  });

  it("returns 400 for a malformed id", async () => {
    const res = await DELETE(new Request("http://localhost", { method: "DELETE" }), ctx("bad"));
    expect(res.status).toBe(400);
  });

  it("returns 404 when the quiz doesn't exist", async () => {
    findByIdMock.mockResolvedValue(null);
    const res = await DELETE(new Request("http://localhost", { method: "DELETE" }), ctx("507f1f77bcf86cd799439011"));
    expect(res.status).toBe(404);
  });

  it("returns 403 when owned by another user", async () => {
    findByIdMock.mockResolvedValue({ userId: "someone_else" });
    const res = await DELETE(new Request("http://localhost", { method: "DELETE" }), ctx("507f1f77bcf86cd799439011"));
    expect(res.status).toBe(403);
  });

  it("deletes the quiz when owned by the caller", async () => {
    const deleteOneMock = vi.fn().mockResolvedValue(undefined);
    findByIdMock.mockResolvedValue({ userId: "user_123", deleteOne: deleteOneMock });
    const res = await DELETE(new Request("http://localhost", { method: "DELETE" }), ctx("507f1f77bcf86cd799439011"));
    expect(res.status).toBe(200);
    expect(deleteOneMock).toHaveBeenCalled();
  });
});


// Production, 2026-12-20: a malformed JSON body made this route throw (bare 500, empty body).
describe("malformed JSON body", () => {
  it.each([["{not json"], ["null"]])("%s -> 400, never a 500", async (raw) => {
    vi.mocked(auth).mockResolvedValue({ userId: "user_123" } as never);
    const res = await PATCH(
      new Request("http://localhost", { method: "PATCH", headers: { "content-type": "application/json" }, body: raw }),
      ctx("507f1f77bcf86cd799439011"),
    );
    expect(res.status).toBe(400);
  });
});
