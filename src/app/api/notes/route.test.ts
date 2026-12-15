// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";
import { MAX_USER_STORAGE_BYTES } from "@/lib/constants";
import { INGEST_ERROR_MESSAGES } from "@/lib/rag/types";

vi.mock("@clerk/nextjs/server", () => ({ auth: vi.fn() }));
vi.mock("@/lib/db", () => ({ connectDB: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/lib/rate-limit", () => ({
  notesRatelimit: { limit: vi.fn().mockResolvedValue({ success: true }) },
}));
const sendMock = vi.fn().mockResolvedValue(undefined);
vi.mock("@/inngest/client", () => ({
  inngest: { send: (...args: unknown[]) => sendMock(...args) },
  NOTE_INGEST_REQUESTED: "note/ingest.requested",
}));

const headMock = vi.fn();
const delMock = vi.fn().mockResolvedValue(undefined);
vi.mock("@vercel/blob", () => {
  class BlobNotFoundError extends Error {}
  return { head: (...a: unknown[]) => headMock(...a), del: (...a: unknown[]) => delMock(...a), BlobNotFoundError };
});

const createMock = vi.fn();
const findMock = vi.fn();
const findOneMock = vi.fn();
const noteSaveMock = vi.fn().mockResolvedValue(undefined);
vi.mock("@/models/note.model", () => ({
  Note: { create: (...args: unknown[]) => createMock(...args), find: (...args: unknown[]) => findMock(...args),
    findOne: (...args: unknown[]) => findOneMock(...args),
  },
}));

import { auth } from "@clerk/nextjs/server";
import { notesRatelimit } from "@/lib/rate-limit";
import { BlobNotFoundError } from "@vercel/blob";
import { POST, GET } from "./route";

const BLOB_URL = "https://abc.public.blob.vercel-storage.com/notes/user_123/lecture-Xy12.pdf";
const goodBody = {
  blobUrl: BLOB_URL,
  pathname: "notes/user_123/lecture-Xy12.pdf",
  name: "lecture.pdf",
  size: 1000,
  contentType: "application/pdf",
};

function makeRequest(body: unknown, raw?: string) {
  return new Request("http://localhost/api/notes", {
    method: "POST",
    body: raw ?? JSON.stringify(body),
  });
}

function makeNote() {
  return {
    _id: "507f1f77bcf86cd799439011",
    userId: "user_123",
    title: "lecture",
    fileType: "pdf",
    status: "processing",
    stage: "queued",
    save: noteSaveMock,
  };
}

describe("POST /api/notes", () => {
  beforeEach(() => {
    vi.mocked(auth).mockResolvedValue({ userId: "user_123" } as never);
    vi.mocked(notesRatelimit.limit).mockResolvedValue({ success: true } as never);
    findMock.mockReturnValue({ select: vi.fn().mockResolvedValue([]) });
    findOneMock.mockReset();
    findOneMock.mockResolvedValue(null);
    createMock.mockReset();
    sendMock.mockReset();
    sendMock.mockResolvedValue(undefined);
    noteSaveMock.mockReset();
    noteSaveMock.mockResolvedValue(undefined);
    createMock.mockResolvedValue(makeNote());
    headMock.mockReset();
    headMock.mockResolvedValue({ url: BLOB_URL, pathname: goodBody.pathname, size: 1000 });
    delMock.mockReset();
    delMock.mockResolvedValue(undefined);
  });

  it("is idempotent: an existing note for the same blob returns 200 and never discards the blob", async () => {
    findOneMock.mockResolvedValue({ toObject: () => ({ _id: "n1", title: "lecture", extractedText: "x" }) });
    const res = await POST(makeRequest(goodBody));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.note._id).toBe("n1");
    expect(body.note.extractedText).toBeUndefined();
    expect(findOneMock).toHaveBeenCalledWith({ userId: "user_123", storageKey: BLOB_URL });
    expect(createMock).not.toHaveBeenCalled();
    expect(sendMock).not.toHaveBeenCalled();
    expect(delMock).not.toHaveBeenCalled();
  });

  it("returns 401 when unauthenticated", async () => {
    vi.mocked(auth).mockResolvedValue({ userId: null } as never);
    const res = await POST(makeRequest(goodBody));
    expect(res.status).toBe(401);
  });

  it("returns 429 when rate limited", async () => {
    vi.mocked(notesRatelimit.limit).mockResolvedValueOnce({ success: false } as never);
    const res = await POST(makeRequest(goodBody));
    expect(res.status).toBe(429);
  });

  it("consumes the upload limit exactly once per upload", async () => {
    vi.mocked(notesRatelimit.limit).mockClear();
    await POST(makeRequest(goodBody));
    expect(notesRatelimit.limit).toHaveBeenCalledTimes(1);
  });

  it("429 JSON carries retryAfterSeconds + resetAt from the limiter's reset", async () => {
    const reset = Date.now() + 90_000;
    vi.mocked(notesRatelimit.limit).mockResolvedValueOnce({ success: false, reset } as never);
    const body = await (await POST(makeRequest(goodBody))).json();
    expect(body.error).toMatchObject({ code: "RATE_LIMITED", message: "You've uploaded a lot of files.", resetAt: new Date(reset).toISOString() });
    expect(body.error.retryAfterSeconds).toBeGreaterThanOrEqual(89);
    expect(body.error.retryAfterSeconds).toBeLessThanOrEqual(90);
  });

  it("returns 400 INVALID_JSON for malformed JSON", async () => {
    const res = await POST(makeRequest(null, "{not json"));
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("INVALID_JSON");
  });

  it("returns 400 INVALID_BODY for schema failures", async () => {
    const res = await POST(makeRequest({ ...goodBody, size: -1 }));
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("INVALID_BODY");
  });

  it.each([
    "notes/user_999/lecture.pdf",
    "notes/user_123/..%2Fuser_999%2Fx.pdf",
    "notes/user_123/../user_999/x.pdf",
    "notes/user_123/sub/x.pdf",
    "notes/user_123/a%2Fb.pdf",
    "notes/user_123/",
    "notes/user_123//x.pdf",
    "notes/user_123/a\\b.pdf",
  ])("returns 403 for pathname %s without calling head", async (pathname) => {
    const res = await POST(makeRequest({ ...goodBody, pathname }));
    expect(res.status).toBe(403);
    expect(headMock).not.toHaveBeenCalled();
    expect(createMock).not.toHaveBeenCalled();
  });

  it("returns 400 for an unsupported extension and does not call head", async () => {
    const res = await POST(makeRequest({ ...goodBody, name: "virus.exe", pathname: "notes/user_123/virus-Ab.exe" }));
    expect(res.status).toBe(400);
    expect(headMock).not.toHaveBeenCalled();
    expect(createMock).not.toHaveBeenCalled();
  });

  it("returns 400 BLOB_NOT_FOUND when head says the blob is missing", async () => {
    headMock.mockRejectedValueOnce(new BlobNotFoundError());
    const res = await POST(makeRequest(goodBody));
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("BLOB_NOT_FOUND");
    expect(createMock).not.toHaveBeenCalled();
  });

  it("rejects a head result whose host is not the blob store", async () => {
    headMock.mockResolvedValueOnce({ url: "https://evil.example/x.pdf", pathname: goodBody.pathname, size: 10 });
    const res = await POST(makeRequest(goodBody));
    expect(res.status).toBe(403);
    expect(createMock).not.toHaveBeenCalled();
  });

  it.each([
    "http://169.254.169.254/notes/user_123/lecture-Xy12.pdf",
    "https://evil.example/notes/user_123/lecture-Xy12.pdf",
    "file:///etc/passwd",
  ])("never stores the client blobUrl %s; uses head.url", async (blobUrl) => {
    const res = await POST(makeRequest({ ...goodBody, blobUrl }));
    expect(res.status).toBe(201);
    expect(headMock).toHaveBeenCalledWith(goodBody.pathname);
    expect(createMock.mock.calls[0][0].storageKey).toBe(BLOB_URL);
  });

  it("uses head.size for the quota, not the client's size (and deletes the blob on 413)", async () => {
    headMock.mockResolvedValueOnce({ url: BLOB_URL, pathname: goodBody.pathname, size: 5000 });
    findMock.mockReturnValue({
      select: vi.fn().mockResolvedValue([{ sizeBytes: MAX_USER_STORAGE_BYTES - 2000 }]),
    });
    const res = await POST(makeRequest({ ...goodBody, size: 1 }));
    expect(res.status).toBe(413);
    expect(createMock).not.toHaveBeenCalled();
    expect(delMock).toHaveBeenCalledWith(BLOB_URL);
  });

  it("a del() failure on rejection does not change the response", async () => {
    headMock.mockResolvedValueOnce({ url: BLOB_URL, pathname: goodBody.pathname, size: MAX_USER_STORAGE_BYTES });
    findMock.mockReturnValue({ select: vi.fn().mockResolvedValue([{ sizeBytes: 1 }]) });
    delMock.mockRejectedValueOnce(new Error("blob down"));
    const res = await POST(makeRequest(goodBody));
    expect(res.status).toBe(413);
  });

  it("creates a queued Note from head's url/size, sends the event, returns 201", async () => {
    const res = await POST(makeRequest(goodBody));
    expect(res.status).toBe(201);
    expect(createMock).toHaveBeenCalledWith({
      userId: "user_123",
      title: "lecture",
      storageKey: BLOB_URL,
      fileType: "pdf",
      sizeBytes: 1000,
      sourceType: "file",
      status: "processing",
      stage: "queued",
    });
    expect(sendMock).toHaveBeenCalledWith({
      name: "note/ingest.requested",
      data: { noteId: "507f1f77bcf86cd799439011", userId: "user_123", reason: "created" },
    });
    const body = await res.json();
    expect(body.note.stage).toBe("queued");
    expect(body.note.extractedText).toBeUndefined();
    expect(delMock).not.toHaveBeenCalled();
  });

  it("derives fileType from the pathname extension, not name or MIME", async () => {
    const pathname = "notes/user_123/data-Ab.csv";
    headMock.mockResolvedValueOnce({ url: "https://abc.public.blob.vercel-storage.com/" + pathname, pathname, size: 10 });
    await POST(makeRequest({ ...goodBody, name: "data.pdf", contentType: "application/pdf", pathname }));
    expect(createMock.mock.calls[0][0].fileType).toBe("csv");
  });

  it("marks the note failed, deletes the blob and returns 500 when inngest.send fails", async () => {
    const createdNote = makeNote() as Record<string, unknown>;
    createMock.mockResolvedValueOnce(createdNote);
    sendMock.mockRejectedValueOnce(new Error("event key missing"));

    const res = await POST(makeRequest(goodBody));

    expect(res.status).toBe(500);
    expect(noteSaveMock).toHaveBeenCalled();
    expect(createdNote.status).toBe("failed");
    expect(createdNote.errorCode).toBe("INTERNAL");
    expect(createdNote.errorMessage).toBe(INGEST_ERROR_MESSAGES.INTERNAL);
    expect(delMock).toHaveBeenCalledWith(BLOB_URL);
  });
});

describe("GET /api/notes", () => {
  function chain(rows: unknown[]) {
    const c = {
      select: vi.fn().mockReturnThis(),
      sort: vi.fn().mockReturnThis(),
      skip: vi.fn().mockReturnThis(),
      limit: vi.fn().mockResolvedValue(rows),
    };
    findMock.mockReturnValue(c);
    return c;
  }

  beforeEach(() => {
    vi.mocked(auth).mockResolvedValue({ userId: "user_123" } as never);
  });

  it("returns 401 when unauthenticated", async () => {
    vi.mocked(auth).mockResolvedValue({ userId: null } as never);
    const res = await GET(new Request("http://localhost/api/notes"));
    expect(res.status).toBe(401);
  });

  it("returns the user's notes newest-first with hasMore=false on a short page", async () => {
    const c = chain([{ _id: "1", title: "Note 1" }]);
    const res = await GET(new Request("http://localhost/api/notes?page=1&limit=20"));
    expect(res.status).toBe(200);
    expect(findMock).toHaveBeenCalledWith({ userId: "user_123" });
    expect(c.select).toHaveBeenCalledWith("-extractedText");
    expect(c.sort).toHaveBeenCalledWith({ createdAt: -1 });
    expect(c.skip).toHaveBeenCalledWith(0);
    expect(c.limit).toHaveBeenCalledWith(21);
    expect(await res.json()).toEqual({ notes: [{ _id: "1", title: "Note 1" }], page: 1, hasMore: false });
  });

  it("returns hasMore=true and trims the extra row", async () => {
    chain([{ _id: "1" }, { _id: "2" }, { _id: "3" }]);
    const res = await GET(new Request("http://localhost/api/notes?page=2&limit=2"));
    const body = await res.json();
    expect(body.notes).toHaveLength(2);
    expect(body.hasMore).toBe(true);
    expect(body.page).toBe(2);
  });

  it("falls back to defaults for invalid params and caps limit at 50", async () => {
    const c = chain([]);
    await GET(new Request("http://localhost/api/notes?page=-3&limit=abc"));
    expect(c.skip).toHaveBeenCalledWith(0);
    expect(c.limit).toHaveBeenCalledWith(21);
    const c2 = chain([]);
    await GET(new Request("http://localhost/api/notes?limit=500"));
    expect(c2.limit).toHaveBeenCalledWith(21);
  });
});
