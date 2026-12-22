// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@clerk/nextjs/server", () => ({ auth: vi.fn() }));
vi.mock("@/lib/db", () => ({ connectDB: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/lib/rate-limit", () => ({
  urlNotesRatelimit: { limit: vi.fn().mockResolvedValue({ success: true }) },
}));
const sendMock = vi.fn();
vi.mock("@/inngest/client", () => ({
  inngest: { send: (...a: unknown[]) => sendMock(...a) },
  NOTE_INGEST_REQUESTED: "note/ingest.requested",
}));
const createMock = vi.fn();
const findOneMock = vi.fn();
vi.mock("@/models/note.model", () => ({
  Note: { create: (...a: unknown[]) => createMock(...a), findOne: (...a: unknown[]) => findOneMock(...a) },
}));

import { auth } from "@clerk/nextjs/server";
import { urlNotesRatelimit } from "@/lib/rate-limit";
import { POST } from "./route";

const saveMock = vi.fn();
function makeNote() {
  const doc = { _id: "507f1f77bcf86cd799439011", userId: "user_123", status: "processing", extractedText: "", save: saveMock };
  return { ...doc, toObject: () => ({ ...doc }) };
}
function req(body: unknown, raw?: string) {
  return new Request("http://localhost/api/notes/url", { method: "POST", body: raw ?? JSON.stringify(body) });
}

describe("POST /api/notes/url", () => {
  beforeEach(() => {
    vi.mocked(auth).mockResolvedValue({ userId: "user_123" } as never);
    vi.mocked(urlNotesRatelimit.limit).mockResolvedValue({ success: true } as never);
    findOneMock.mockReset().mockResolvedValue(null);
    createMock.mockReset().mockResolvedValue(makeNote());
    sendMock.mockReset().mockResolvedValue(undefined);
    saveMock.mockReset().mockResolvedValue(undefined);
  });

  it("401 when unauthenticated", async () => {
    vi.mocked(auth).mockResolvedValue({ userId: null } as never);
    expect((await POST(req({ url: "https://example.com" }))).status).toBe(401);
  });

  it("429 when rate limited", async () => {
    vi.mocked(urlNotesRatelimit.limit).mockResolvedValue({ success: false } as never);
    expect((await POST(req({ url: "https://example.com" }))).status).toBe(429);
  });

  it("429 JSON carries retryAfterSeconds + resetAt from the limiter's reset", async () => {
    const reset = Date.now() + 30 * 60_000;
    vi.mocked(urlNotesRatelimit.limit).mockResolvedValue({ success: false, reset } as never);
    const body = await (await POST(req({ url: "https://example.com" }))).json();
    expect(body.error).toMatchObject({ code: "RATE_LIMITED", message: "You've added a lot of links.", resetAt: new Date(reset).toISOString() });
    expect(body.error.retryAfterSeconds).toBeGreaterThanOrEqual(1799);
  });

  it("400 INVALID_JSON for malformed JSON", async () => {
    const res = await POST(req(null, "{nope"));
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("INVALID_JSON");
  });

  it("400 INVALID_BODY for a missing url", async () => {
    const res = await POST(req({}));
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("INVALID_BODY");
  });

  it("400 URL_BLOCKED for a loopback address", async () => {
    const res = await POST(req({ url: "http://127.0.0.1/" }));
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("URL_BLOCKED");
    expect(createMock).not.toHaveBeenCalled();
  });

  it("400 URL_INVALID for ftp", async () => {
    const res = await POST(req({ url: "ftp://example.com/x" }));
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("URL_INVALID");
  });

  it("creates a queued url note, sends the event, returns 201 without extractedText", async () => {
    const res = await POST(req({ url: "https://Example.com/a b" }));
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.note.extractedText).toBeUndefined();
    const href = "https://example.com/a%20b";
    expect(createMock).toHaveBeenCalledWith({
      userId: "user_123",
      title: "example.com",
      storageKey: href,
      sourceUrl: href,
      sourceType: "url",
      fileType: "html",
      sizeBytes: 0,
      status: "processing",
      stage: "queued",
    });
    expect(sendMock).toHaveBeenCalledWith({
      name: "note/ingest.requested",
      data: { noteId: "507f1f77bcf86cd799439011", userId: "user_123", reason: "created" },
    });
  });

  it("dedupes the same normalised url by the same user within 10 minutes (200, existing note)", async () => {
    findOneMock.mockResolvedValue({ toObject: () => ({ _id: "existing", extractedText: "x" }) });
    const res = await POST(req({ url: "https://example.com" }));
    expect(res.status).toBe(200);
    expect((await res.json()).note._id).toBe("existing");
    const filter = findOneMock.mock.calls[0][0];
    expect(filter.userId).toBe("user_123");
    expect(filter.sourceType).toBe("url");
    expect(filter.storageKey).toBe("https://example.com/");
    expect(filter.createdAt.$gte).toBeInstanceOf(Date);
    const age = Date.now() - filter.createdAt.$gte.getTime();
    expect(age).toBeGreaterThan(9 * 60_000);
    expect(age).toBeLessThan(11 * 60_000);
    expect(createMock).not.toHaveBeenCalled();
    expect(sendMock).not.toHaveBeenCalled();
  });

  it("marks the note failed INTERNAL and returns 500 when the send fails", async () => {
    const note = makeNote();
    createMock.mockResolvedValue(note);
    sendMock.mockRejectedValue(new Error("down"));
    const res = await POST(req({ url: "https://example.com" }));
    expect(res.status).toBe(500);
    expect(note.status).toBe("failed");
    expect(saveMock).toHaveBeenCalled();
  });
});
