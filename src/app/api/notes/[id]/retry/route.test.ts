import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@clerk/nextjs/server", () => ({ auth: vi.fn() }));
vi.mock("@/lib/db", () => ({ connectDB: vi.fn().mockResolvedValue(undefined) }));

const findByIdMock = vi.fn();
vi.mock("@/models/note.model", () => ({ Note: { findById: (...args: unknown[]) => findByIdMock(...args) } }));

const sendMock = vi.fn();
vi.mock("@/inngest/client", () => ({
  inngest: { send: (...args: unknown[]) => sendMock(...args) },
  NOTE_UPLOADED_EVENT: "note/uploaded",
}));

import { auth } from "@clerk/nextjs/server";
import { POST } from "./route";

function ctx(id: string) {
  return { params: Promise.resolve({ id }) };
}

function req() {
  return new Request("http://localhost", { method: "POST" });
}

function failedNote(overrides: Record<string, unknown> = {}) {
  return {
    _id: { toString: () => "507f1f77bcf86cd799439011" },
    userId: "user_123",
    status: "failed",
    save: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

describe("POST /api/notes/[id]/retry", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(auth).mockResolvedValue({ userId: "user_123" } as never);
  });

  it("returns 401 when unauthenticated", async () => {
    vi.mocked(auth).mockResolvedValue({ userId: null } as never);
    const res = await POST(req(), ctx("507f1f77bcf86cd799439011"));
    expect(res.status).toBe(401);
  });

  it("returns 400 for a malformed note id", async () => {
    const res = await POST(req(), ctx("bad-id"));
    expect(res.status).toBe(400);
  });

  it("returns 404 when the note doesn't exist", async () => {
    findByIdMock.mockResolvedValue(null);
    const res = await POST(req(), ctx("507f1f77bcf86cd799439011"));
    expect(res.status).toBe(404);
  });

  it("returns 403 when the note belongs to another user", async () => {
    findByIdMock.mockResolvedValue(failedNote({ userId: "someone_else" }));
    const res = await POST(req(), ctx("507f1f77bcf86cd799439011"));
    expect(res.status).toBe(403);
  });

  it("returns 400 when the note isn't in the failed state", async () => {
    findByIdMock.mockResolvedValue(failedNote({ status: "ready" }));
    const res = await POST(req(), ctx("507f1f77bcf86cd799439011"));
    expect(res.status).toBe(400);
    expect(sendMock).not.toHaveBeenCalled();
  });

  it("flips the note to processing and re-sends the uploaded event", async () => {
    const note = failedNote();
    findByIdMock.mockResolvedValue(note);
    sendMock.mockResolvedValue(undefined);

    const res = await POST(req(), ctx("507f1f77bcf86cd799439011"));

    expect(res.status).toBe(200);
    expect(note.status).toBe("processing");
    expect(note.save).toHaveBeenCalled();
    expect(sendMock).toHaveBeenCalledWith({
      name: "note/uploaded",
      data: { noteId: "507f1f77bcf86cd799439011" },
    });
  });

  it("flips the note back to failed and returns 500 when the event can't be queued", async () => {
    const note = failedNote();
    findByIdMock.mockResolvedValue(note);
    sendMock.mockRejectedValue(new Error("inngest down"));

    const res = await POST(req(), ctx("507f1f77bcf86cd799439011"));

    expect(res.status).toBe(500);
    expect(note.status).toBe("failed");
    // Two saves: processing first, then back to failed after the send error.
    expect(note.save).toHaveBeenCalledTimes(2);
  });
});
