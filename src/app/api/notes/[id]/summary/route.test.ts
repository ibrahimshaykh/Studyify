import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@clerk/nextjs/server", () => ({ auth: vi.fn() }));
vi.mock("@/lib/db", () => ({ connectDB: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/lib/rate-limit", () => ({
  summariesRatelimit: { limit: vi.fn().mockResolvedValue({ success: true }) },
}));
vi.mock("@/lib/summaries/generate", () => ({ generateSummary: vi.fn() }));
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

const findOneAndUpdateMock = vi.fn();
vi.mock("@/models/summary.model", () => ({
  Summary: {
    findOneAndUpdate: (...args: unknown[]) => findOneAndUpdateMock(...args),
  },
}));

import { GENERATION_MODEL_ID } from "@/lib/ai/model-ids";
import { AllowanceExceededError } from "@/lib/usage/types";
import { auth } from "@clerk/nextjs/server";
import { generateSummary } from "@/lib/summaries/generate";
import { POST } from "./route";

function ctx(id: string) {
  return { params: Promise.resolve({ id }) };
}

describe("POST /api/notes/[id]/summary", () => {
  beforeEach(() => {
    fastUsed = 0;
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
      expect.objectContaining({ content: "## Overview\nA summary.", aiModel: GENERATION_MODEL_ID }),
      expect.objectContaining({ upsert: true })
    );
    const { usageMeter } = await import("@/lib/usage/usage");
    expect(usageMeter).toHaveBeenCalledWith("user_123", GENERATION_MODEL_ID, "UTC");
    expect(vi.mocked(generateSummary).mock.calls[0][1]).toEqual({ meter });
  });

  it("returns 429 when rate limited", async () => {
    const { summariesRatelimit } = await import("@/lib/rate-limit");
    vi.mocked(summariesRatelimit.limit).mockResolvedValueOnce({ success: false } as never);
    const res = await POST(new Request("http://localhost", { method: "POST" }), ctx("507f1f77bcf86cd799439011"));
    expect(res.status).toBe(429);
  });

  it("blocks with 429 ALLOWANCE_REACHED before any provider call when the generation model's allowance is used up", async () => {
    fastUsed = 50_000;
    const res = await POST(new Request("http://localhost", { method: "POST" }), ctx("507f1f77bcf86cd799439011"));
    expect(res.status).toBe(429);
    const body = await res.json();
    expect(body.error).toMatchObject({ code: "ALLOWANCE_REACHED", used: 50_000, allowance: 50_000, resetAt: "2099-01-01T00:00:00.000Z" });
    expect(body.error.message).toBe("You've used today's allowance for Qwen (fast responses).");
    expect(generateSummary).not.toHaveBeenCalled();
  });

  it("a reservation refused mid-way (parallel requests) is a 429 ALLOWANCE_REACHED, not a 502", async () => {
    findByIdNoteMock.mockResolvedValue({ _id: "507f1f77bcf86cd799439011", userId: "user_123", title: "L", status: "ready", extractedText: "Some real note content here." });
    vi.mocked(generateSummary).mockRejectedValue(new Error("You've used today's allowance for Qwen (fast responses).", {
      cause: new AllowanceExceededError({ modelId: "qwen-3.8-27b", label: "Qwen (fast responses)", used: 48_000, allowance: 50_000, resetAt: "2099-01-01T00:00:00.000Z" }),
    }));
    const res = await POST(new Request("http://localhost", { method: "POST" }), ctx("507f1f77bcf86cd799439011"));
    expect(res.status).toBe(429);
    expect((await res.json()).error).toMatchObject({ code: "ALLOWANCE_REACHED", used: 48_000, allowance: 50_000 });
  });
});
