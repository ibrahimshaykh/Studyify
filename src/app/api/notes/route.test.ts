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
const sendMock = vi.fn().mockResolvedValue(undefined);
vi.mock("@/inngest/client", () => ({
  inngest: { send: (...args: unknown[]) => sendMock(...args) },
  NOTE_UPLOADED_EVENT: "note/uploaded",
}));

const createMock = vi.fn();
const findMock = vi.fn();
const noteSaveMock = vi.fn().mockResolvedValue(undefined);
vi.mock("@/models/note.model", () => ({
  Note: { create: (...args: unknown[]) => createMock(...args), find: (...args: unknown[]) => findMock(...args) },
}));

import { auth } from "@clerk/nextjs/server";
import { NOTE_UPLOADED_EVENT } from "@/inngest/client";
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
    noteSaveMock.mockClear();
    noteSaveMock.mockResolvedValue(undefined);
    createMock.mockResolvedValue({
      _id: "507f1f77bcf86cd799439011",
      userId: "user_123",
      title: "lecture.pdf",
      fileType: "pdf",
      status: "processing",
      save: noteSaveMock,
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

  it("creates a processing Note, sends the extraction event, and returns 201", async () => {
    const res = await POST(makeRequest({ name: "lecture.pdf", type: "application/pdf", content: "pdf bytes" }));
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.note.status).toBe("processing");
    expect(sendMock).toHaveBeenCalledWith({
      name: NOTE_UPLOADED_EVENT,
      data: { noteId: "507f1f77bcf86cd799439011" },
    });
  });

  it("marks the note failed and returns 500 when inngest.send fails", async () => {
    const createdNote = {
      _id: "507f1f77bcf86cd799439011",
      userId: "user_123",
      title: "lecture.pdf",
      fileType: "pdf",
      status: "processing",
      save: noteSaveMock,
    };
    createMock.mockResolvedValueOnce(createdNote);
    sendMock.mockRejectedValueOnce(new Error("event key missing"));

    const res = await POST(makeRequest({ name: "lecture.pdf", type: "application/pdf", content: "pdf bytes" }));

    expect(res.status).toBe(500);
    expect(noteSaveMock).toHaveBeenCalled();
    expect(createdNote.status).toBe("failed");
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
    const selectMock = vi.fn().mockReturnThis();
    const sortMock = vi.fn().mockReturnThis();
    const skipMock = vi.fn().mockReturnThis();
    const limitMock = vi.fn().mockResolvedValue([{ _id: "1", title: "Note 1" }]);
    findMock.mockReturnValue({ select: selectMock, sort: sortMock, skip: skipMock, limit: limitMock });

    const res = await GET(new Request("http://localhost/api/notes?page=1&pageSize=20"));
    expect(res.status).toBe(200);
    expect(findMock).toHaveBeenCalledWith({ userId: "user_123" });
    expect(selectMock).toHaveBeenCalledWith("-extractedText");
    expect(sortMock).toHaveBeenCalledWith({ createdAt: -1 });
    expect(skipMock).toHaveBeenCalledWith(0);
    expect(limitMock).toHaveBeenCalledWith(20);
    const body = await res.json();
    expect(body.notes).toEqual([{ _id: "1", title: "Note 1" }]);
  });
});
