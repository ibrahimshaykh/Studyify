import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@clerk/nextjs/server", () => ({ auth: vi.fn() }));
vi.mock("@/lib/db", () => ({ connectDB: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/lib/rate-limit", () => ({
  summariesRatelimit: { limit: vi.fn().mockResolvedValue({ success: true }) },
}));
vi.mock("@/lib/summaries/generate", () => ({ generateSummary: vi.fn() }));

const findByIdNoteMock = vi.fn();
vi.mock("@/models/note.model", () => ({ Note: { findById: (...args: unknown[]) => findByIdNoteMock(...args) } }));

const findByIdSummaryMock = vi.fn();
const findOneAndUpdateMock = vi.fn();
vi.mock("@/models/summary.model", () => ({
  Summary: {
    findById: (...args: unknown[]) => findByIdSummaryMock(...args),
    findOneAndUpdate: (...args: unknown[]) => findOneAndUpdateMock(...args),
  },
}));

import { auth } from "@clerk/nextjs/server";
import { generateSummary } from "@/lib/summaries/generate";
import { POST, DELETE } from "./route";

function ctx(id: string) {
  return { params: Promise.resolve({ id }) };
}

describe("POST /api/summaries/[id]", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(auth).mockResolvedValue({ userId: "user_123" } as never);
  });

  it("returns 401 when unauthenticated", async () => {
    vi.mocked(auth).mockResolvedValue({ userId: null } as never);
    const res = await POST(new Request("http://localhost", { method: "POST" }), ctx("507f1f77bcf86cd799439011"));
    expect(res.status).toBe(401);
  });

  it("returns 400 for a malformed note id", async () => {
    const res = await POST(new Request("http://localhost", { method: "POST" }), ctx("bad-id"));
    expect(res.status).toBe(400);
  });

  it("returns 404 when the note doesn't exist", async () => {
    findByIdNoteMock.mockResolvedValue(null);
    const res = await POST(new Request("http://localhost", { method: "POST" }), ctx("507f1f77bcf86cd799439011"));
    expect(res.status).toBe(404);
  });

  it("returns 403 when the note belongs to another user", async () => {
    findByIdNoteMock.mockResolvedValue({ userId: "someone_else" });
    const res = await POST(new Request("http://localhost", { method: "POST" }), ctx("507f1f77bcf86cd799439011"));
    expect(res.status).toBe(403);
  });

  it("returns 422 when the note has no extractable text", async () => {
    findByIdNoteMock.mockResolvedValue({ userId: "user_123", status: "ready", extractedText: "   " });
    const res = await POST(new Request("http://localhost", { method: "POST" }), ctx("507f1f77bcf86cd799439011"));
    expect(res.status).toBe(422);
  });

  it("returns 400 when the note is still processing", async () => {
    findByIdNoteMock.mockResolvedValue({ userId: "user_123", status: "processing", extractedText: "" });
    const res = await POST(new Request("http://localhost", { method: "POST" }), ctx("507f1f77bcf86cd799439011"));
    expect(res.status).toBe(400);
  });

  it("generates and upserts a summary on success", async () => {
    findByIdNoteMock.mockResolvedValue({
      _id: "507f1f77bcf86cd799439011",
      userId: "user_123",
      title: "Lecture 1",
      status: "ready",
      extractedText: "Some real note content here.",
    });
    vi.mocked(generateSummary).mockResolvedValue("## Overview\nA summary.");
    findOneAndUpdateMock.mockResolvedValue({ content: "## Overview\nA summary." });

    const res = await POST(new Request("http://localhost", { method: "POST" }), ctx("507f1f77bcf86cd799439011"));
    expect(res.status).toBe(200);
    expect(findOneAndUpdateMock).toHaveBeenCalledWith(
      { userId: "user_123", noteId: "507f1f77bcf86cd799439011" },
      expect.objectContaining({ content: "## Overview\nA summary." }),
      expect.objectContaining({ upsert: true })
    );
  });

  it("returns 429 when rate limited", async () => {
    const { summariesRatelimit } = await import("@/lib/rate-limit");
    vi.mocked(summariesRatelimit.limit).mockResolvedValueOnce({ success: false } as never);
    const res = await POST(new Request("http://localhost", { method: "POST" }), ctx("507f1f77bcf86cd799439011"));
    expect(res.status).toBe(429);
  });
});

describe("DELETE /api/summaries/[id]", () => {
  beforeEach(() => {
    vi.mocked(auth).mockResolvedValue({ userId: "user_123" } as never);
  });

  it("returns 400 for a malformed id", async () => {
    const res = await DELETE(new Request("http://localhost", { method: "DELETE" }), ctx("bad"));
    expect(res.status).toBe(400);
  });

  it("returns 404 when the summary doesn't exist", async () => {
    findByIdSummaryMock.mockResolvedValue(null);
    const res = await DELETE(
      new Request("http://localhost", { method: "DELETE" }),
      ctx("507f1f77bcf86cd799439011")
    );
    expect(res.status).toBe(404);
  });

  it("returns 403 when owned by another user", async () => {
    findByIdSummaryMock.mockResolvedValue({ userId: "someone_else" });
    const res = await DELETE(
      new Request("http://localhost", { method: "DELETE" }),
      ctx("507f1f77bcf86cd799439011")
    );
    expect(res.status).toBe(403);
  });

  it("deletes the summary when owned by the caller", async () => {
    const deleteOneMock = vi.fn().mockResolvedValue(undefined);
    findByIdSummaryMock.mockResolvedValue({ userId: "user_123", deleteOne: deleteOneMock });
    const res = await DELETE(
      new Request("http://localhost", { method: "DELETE" }),
      ctx("507f1f77bcf86cd799439011")
    );
    expect(res.status).toBe(200);
    expect(deleteOneMock).toHaveBeenCalled();
  });
});
