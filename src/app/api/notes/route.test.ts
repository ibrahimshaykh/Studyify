// NOTE: under the project's default jsdom test environment, `Request#formData()`
// (backed by Node's undici fetch implementation) parses multipart bodies into
// undici's `File` class, which is not `instanceof`-compatible with jsdom's
// global `File` used to construct the FormData in this test (a realm mismatch,
// same class of issue as office.test.ts's adm-zip Buffer problem). Running
// this file under the plain "node" environment keeps `File` consistent end to
// end so `file instanceof File` in the route works as in production.
// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@clerk/nextjs/server", () => ({ auth: vi.fn() }));
vi.mock("@/lib/db", () => ({ connectDB: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/lib/rate-limit", () => ({
  notesRatelimit: { limit: vi.fn().mockResolvedValue({ success: true }) },
}));
vi.mock("@/lib/blob", () => ({
  uploadNoteFile: vi.fn().mockResolvedValue({ url: "https://blob.vercel-storage.com/notes/x.pdf" }),
}));
vi.mock("@/lib/text-extraction", () => ({ extractNoteText: vi.fn().mockResolvedValue("extracted text") }));
vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>();
  return { ...actual, after: vi.fn((cb: () => unknown) => cb()) };
});

const createMock = vi.fn();
const findMock = vi.fn();
vi.mock("@/models/note.model", () => ({
  Note: { create: (...args: unknown[]) => createMock(...args), find: (...args: unknown[]) => findMock(...args) },
}));

import { auth } from "@clerk/nextjs/server";
import { POST, GET } from "./route";

function makeRequest(file: { name: string; type: string; content: string }) {
  const formData = new FormData();
  formData.set("file", new File([file.content], file.name, { type: file.type }));
  return new Request("http://localhost/api/notes", { method: "POST", body: formData });
}

describe("POST /api/notes", () => {
  beforeEach(() => {
    vi.mocked(auth).mockResolvedValue({ userId: "user_123" } as never);
    findMock.mockReturnValue({ select: vi.fn().mockResolvedValue([]) });
    createMock.mockResolvedValue({
      _id: "507f1f77bcf86cd799439011",
      userId: "user_123",
      title: "lecture.pdf",
      fileType: "pdf",
      status: "processing",
      save: vi.fn().mockResolvedValue(undefined),
    });
  });

  it("returns 401 when unauthenticated", async () => {
    vi.mocked(auth).mockResolvedValue({ userId: null } as never);
    const res = await POST(makeRequest({ name: "a.pdf", type: "application/pdf", content: "x" }));
    expect(res.status).toBe(401);
  });

  it("returns 400 for an unsupported file type", async () => {
    const res = await POST(makeRequest({ name: "a.zip", type: "application/zip", content: "x" }));
    expect(res.status).toBe(400);
  });

  it("returns 429 when rate limited", async () => {
    const { notesRatelimit } = await import("@/lib/rate-limit");
    vi.mocked(notesRatelimit.limit).mockResolvedValueOnce({ success: false } as never);
    const res = await POST(makeRequest({ name: "a.pdf", type: "application/pdf", content: "x" }));
    expect(res.status).toBe(429);
  });

  it("creates a processing Note and returns 201 on a valid upload", async () => {
    const res = await POST(makeRequest({ name: "lecture.pdf", type: "application/pdf", content: "pdf bytes" }));
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.note.status).toBe("processing");
    expect(createMock).toHaveBeenCalledWith(
      expect.objectContaining({ userId: "user_123", fileType: "pdf", status: "processing" })
    );
  });

  it("does not throw when both text extraction and the failure-path save reject", async () => {
    const { extractNoteText } = await import("@/lib/text-extraction");
    vi.mocked(extractNoteText).mockRejectedValueOnce(new Error("extraction blew up"));

    const saveMock = vi.fn().mockRejectedValue(new Error("db unreachable"));
    createMock.mockResolvedValueOnce({
      _id: "507f1f77bcf86cd799439011",
      userId: "user_123",
      title: "lecture.pdf",
      fileType: "pdf",
      status: "processing",
      save: saveMock,
    });

    // The route's after() callback runs synchronously (mocked above) and must
    // resolve cleanly even when both saves fail; a rejection here would mean
    // an unhandled rejection in production since the response is already sent.
    await expect(
      POST(makeRequest({ name: "lecture.pdf", type: "application/pdf", content: "pdf bytes" }))
    ).resolves.toBeInstanceOf(Response);

    // The mocked after() callback fires without being awaited by POST, so
    // give its internal try/catch a chance to settle before asserting.
    await vi.waitFor(() => expect(saveMock).toHaveBeenCalledTimes(1));
  });
});

describe("GET /api/notes", () => {
  beforeEach(() => {
    vi.mocked(auth).mockResolvedValue({ userId: "user_123" } as never);
  });

  it("returns 401 when unauthenticated", async () => {
    vi.mocked(auth).mockResolvedValue({ userId: null } as never);
    const res = await GET(new Request("http://localhost/api/notes"));
    expect(res.status).toBe(401);
  });

  it("returns the user's notes sorted newest-first, paginated", async () => {
    const sortMock = vi.fn().mockReturnThis();
    const skipMock = vi.fn().mockReturnThis();
    const limitMock = vi.fn().mockResolvedValue([{ _id: "1", title: "Note 1" }]);
    findMock.mockReturnValue({ sort: sortMock, skip: skipMock, limit: limitMock });

    const res = await GET(new Request("http://localhost/api/notes?page=1&pageSize=20"));
    expect(res.status).toBe(200);
    expect(findMock).toHaveBeenCalledWith({ userId: "user_123" });
    expect(sortMock).toHaveBeenCalledWith({ createdAt: -1 });
    expect(skipMock).toHaveBeenCalledWith(0);
    expect(limitMock).toHaveBeenCalledWith(20);
    const body = await res.json();
    expect(body.notes).toEqual([{ _id: "1", title: "Note 1" }]);
  });
});
