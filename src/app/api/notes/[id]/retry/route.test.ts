import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@clerk/nextjs/server", () => ({ auth: vi.fn() }));
vi.mock("@/lib/db", () => ({ connectDB: vi.fn().mockResolvedValue(undefined) }));

const findOneMock = vi.fn();
vi.mock("@/models/note.model", () => ({ Note: { findOne: (...args: unknown[]) => findOneMock(...args) } }));

const sendMock = vi.fn();
vi.mock("@/inngest/client", () => ({
  inngest: { send: (...args: unknown[]) => sendMock(...args) },
  NOTE_INGEST_REQUESTED: "note/ingest.requested",
}));

import { auth } from "@clerk/nextjs/server";
import { POST } from "./route";

const ID = "507f1f77bcf86cd799439011";
function ctx(id: string) {
  return { params: Promise.resolve({ id }) };
}
function req() {
  return new Request("http://localhost", { method: "POST" });
}
function makeNote(overrides: Record<string, unknown> = {}) {
  return {
    _id: { toString: () => ID },
    userId: "user_123",
    status: "failed",
    chunkCount: 0,
    errorCode: "FETCH_FAILED",
    errorMessage: "boom",
    save: vi.fn().mockResolvedValue(undefined),
    markModified: vi.fn(),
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
    expect((await POST(req(), ctx(ID))).status).toBe(401);
  });

  it("returns 400 for a malformed note id", async () => {
    expect((await POST(req(), ctx("bad-id"))).status).toBe(400);
  });

  it("returns 404 (not 403) when the note isn't the caller's; looks up by id AND userId", async () => {
    findOneMock.mockResolvedValue(null);
    const res = await POST(req(), ctx(ID));
    expect(res.status).toBe(404);
    expect(findOneMock).toHaveBeenCalledWith({ _id: ID, userId: "user_123" });
    expect(sendMock).not.toHaveBeenCalled();
  });

  it("returns 409 for a ready note that has chunks", async () => {
    findOneMock.mockResolvedValue(makeNote({ status: "ready", chunkCount: 12 }));
    const res = await POST(req(), ctx(ID));
    expect(res.status).toBe(409);
    expect(sendMock).not.toHaveBeenCalled();
  });

  it("returns 409 for a processing note", async () => {
    findOneMock.mockResolvedValue(makeNote({ status: "processing" }));
    expect((await POST(req(), ctx(ID))).status).toBe(409);
  });

  it("failed: flips to processing/queued, clears errors, sends reason retry", async () => {
    const note = makeNote();
    findOneMock.mockResolvedValue(note);
    sendMock.mockResolvedValue(undefined);

    const res = await POST(req(), ctx(ID));

    expect(res.status).toBe(200);
    expect(note.status).toBe("processing");
    expect((note as Record<string, unknown>).stage).toBe("queued");
    expect(note.errorCode).toBeUndefined();
    expect(note.errorMessage).toBeUndefined();
    expect(sendMock).toHaveBeenCalledWith({
      name: "note/ingest.requested",
      data: { noteId: ID, userId: "user_123", reason: "retry" },
    });
  });

  it("clears resumeAt on retry and restores it if the event can't be queued", async () => {
    const resumeAt = new Date("2026-12-13T08:00:00Z");
    const note = makeNote({ errorCode: "EMBEDDING_LIMIT", resumeAt });
    findOneMock.mockResolvedValue(note);
    sendMock.mockResolvedValue(undefined);
    await POST(req(), ctx(ID));
    expect((note as Record<string, unknown>).resumeAt).toBeUndefined();

    const again = makeNote({ errorCode: "EMBEDDING_LIMIT", resumeAt });
    findOneMock.mockResolvedValue(again);
    sendMock.mockRejectedValue(new Error("inngest down"));
    await POST(req(), ctx(ID));
    expect((again as Record<string, unknown>).resumeAt).toBe(resumeAt);
  });

  it("ready with chunkCount 0 is retryable and stays ready", async () => {
    const note = makeNote({ status: "ready", chunkCount: 0, errorCode: undefined, errorMessage: undefined });
    findOneMock.mockResolvedValue(note);
    sendMock.mockResolvedValue(undefined);
    const res = await POST(req(), ctx(ID));
    expect(res.status).toBe(200);
    expect(note.status).toBe("ready");
    expect(sendMock).toHaveBeenCalledTimes(1);
  });

  it("restores failed state and returns 500 when the event can't be queued", async () => {
    const note = makeNote();
    findOneMock.mockResolvedValue(note);
    sendMock.mockRejectedValue(new Error("inngest down"));

    const res = await POST(req(), ctx(ID));

    expect(res.status).toBe(500);
    expect(note.status).toBe("failed");
    expect(note.errorCode).toBe("FETCH_FAILED");
    expect(note.save).toHaveBeenCalledTimes(2);
  });

  // Production, 2026-12-20: Inngest Cloud wasn't synced after a deploy, so every upload sat on "Queued…"
  // forever and Retry was refused (409) because the note wasn't failed.
  describe("a note stuck in the queue", () => {
    const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000);

    it("is re-queued once it has sat in 'queued' for 15 minutes", async () => {
      const note = makeNote({ status: "processing", stage: "queued", errorCode: undefined, errorMessage: undefined, updatedAt: minutesAgo(16) });
      findOneMock.mockResolvedValue(note);
      sendMock.mockResolvedValue(undefined);
      const res = await POST(req(), ctx(ID));
      expect(res.status).toBe(200);
      expect(note.status).toBe("processing");
      expect(note.markModified).toHaveBeenCalledWith("stage");
      expect(note.save).toHaveBeenCalledTimes(1);
      expect(sendMock).toHaveBeenCalledWith({
        name: "note/ingest.requested",
        data: { noteId: ID, userId: "user_123", reason: "retry" },
      });
    });

    it("is refused while it was queued recently", async () => {
      findOneMock.mockResolvedValue(makeNote({ status: "processing", stage: "queued", updatedAt: minutesAgo(2) }));
      expect((await POST(req(), ctx(ID))).status).toBe(409);
      expect(sendMock).not.toHaveBeenCalled();
    });

    it("is refused once a run has moved it past 'queued', however old", async () => {
      findOneMock.mockResolvedValue(makeNote({ status: "processing", stage: "embedding", updatedAt: minutesAgo(60) }));
      expect((await POST(req(), ctx(ID))).status).toBe(409);
      expect(sendMock).not.toHaveBeenCalled();
    });
  });
});
