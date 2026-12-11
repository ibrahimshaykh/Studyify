import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@clerk/nextjs/server", () => ({ auth: vi.fn() }));
vi.mock("@/lib/db", () => ({ connectDB: vi.fn().mockResolvedValue(undefined) }));

const calls: string[] = [];
const findOneMock = vi.fn();
const noteDeleteOne = vi.fn();
const noteExists = vi.fn();
vi.mock("@/models/note.model", () => ({
  Note: {
    findOne: (...a: unknown[]) => findOneMock(...a),
    deleteOne: (...a: unknown[]) => noteDeleteOne(...a),
    exists: (...a: unknown[]) => noteExists(...a),
  },
}));

const blobDelete = vi.fn();
vi.mock("@/lib/blob", () => ({ deleteNoteFile: (...a: unknown[]) => blobDelete(...a) }));

const summaryDelete = vi.fn();
const quizDelete = vi.fn();
const chunkDelete = vi.fn();
const artifactDelete = vi.fn();
vi.mock("@/models/summary.model", () => ({ Summary: { deleteOne: (...a: unknown[]) => summaryDelete(...a) } }));
vi.mock("@/models/quiz.model", () => ({ Quiz: { deleteOne: (...a: unknown[]) => quizDelete(...a) } }));
vi.mock("@/models/chunk.model", () => ({ Chunk: { deleteMany: (...a: unknown[]) => chunkDelete(...a) } }));
vi.mock("@/models/ingest-artifact.model", () => ({
  IngestArtifact: { deleteMany: (...a: unknown[]) => artifactDelete(...a) },
}));

const sendMock = vi.fn();
vi.mock("@/inngest/client", () => ({
  inngest: { send: (...a: unknown[]) => sendMock(...a) },
  NOTE_DELETED: "note/deleted",
}));

import { auth } from "@clerk/nextjs/server";
import { GET, DELETE } from "./route";

const ID = "507f1f77bcf86cd799439011";
const KEY = "https://blob.vercel-storage.com/notes/x.pdf";
function ctx(id: string) {
  return { params: Promise.resolve({ id }) };
}
function del(id = ID) {
  return DELETE(new Request(`http://localhost/api/notes/${id}`, { method: "DELETE" }), ctx(id));
}
function makeNote(o: Record<string, unknown> = {}) {
  return { _id: ID, userId: "user_123", storageKey: KEY, sourceType: "file", ...o };
}

beforeEach(() => {
  vi.clearAllMocks();
  calls.length = 0;
  vi.mocked(auth).mockResolvedValue({ userId: "user_123" } as never);
  sendMock.mockImplementation(async () => void calls.push("event"));
  noteDeleteOne.mockImplementation(async () => void calls.push("note"));
  chunkDelete.mockImplementation(async () => void calls.push("chunks"));
  summaryDelete.mockImplementation(async () => void calls.push("summary"));
  quizDelete.mockImplementation(async () => void calls.push("quiz"));
  artifactDelete.mockImplementation(async () => void calls.push("artifacts"));
  blobDelete.mockImplementation(async () => void calls.push("blob"));
  noteExists.mockResolvedValue(null);
});

describe("GET /api/notes/[id]", () => {
  it("returns 400 for a malformed id", async () => {
    const res = await GET(new Request("http://localhost/x"), ctx("not-an-id"));
    expect(res.status).toBe(400);
  });

  it("returns 404 for a missing or foreign note (owner-scoped lookup)", async () => {
    findOneMock.mockResolvedValue(null);
    const res = await GET(new Request("http://localhost/x"), ctx(ID));
    expect(res.status).toBe(404);
    expect(findOneMock).toHaveBeenCalledWith({ _id: ID, userId: "user_123" });
  });

  it("returns the note", async () => {
    findOneMock.mockResolvedValue({ userId: "user_123", title: "Lecture 1" });
    const res = await GET(new Request("http://localhost/x"), ctx(ID));
    expect(res.status).toBe(200);
    expect((await res.json()).note.title).toBe("Lecture 1");
  });
});

describe("DELETE /api/notes/[id]", () => {
  it("returns 401 when unauthenticated", async () => {
    vi.mocked(auth).mockResolvedValue({ userId: null } as never);
    expect((await del()).status).toBe(401);
  });

  it("returns 400 for a malformed id", async () => {
    expect((await del("bad")).status).toBe(400);
  });

  it("returns 404 and deletes nothing for another user's note", async () => {
    findOneMock.mockResolvedValue(null);
    const res = await del();
    expect(res.status).toBe(404);
    expect(findOneMock).toHaveBeenCalledWith({ _id: ID, userId: "user_123" });
    expect(sendMock).not.toHaveBeenCalled();
    expect(noteDeleteOne).not.toHaveBeenCalled();
    expect(blobDelete).not.toHaveBeenCalled();
  });

  it("sends NOTE_DELETED, deletes the note BEFORE chunks, then the blob last", async () => {
    findOneMock.mockResolvedValue(makeNote());
    const res = await del();
    expect(res.status).toBe(200);
    expect(sendMock).toHaveBeenCalledWith({ name: "note/deleted", data: { noteId: ID, userId: "user_123" } });
    expect(noteDeleteOne).toHaveBeenCalledWith({ _id: ID, userId: "user_123" });
    expect(chunkDelete).toHaveBeenCalledWith({ noteId: ID, userId: "user_123" });
    expect(summaryDelete).toHaveBeenCalled();
    expect(quizDelete).toHaveBeenCalled();
    expect(artifactDelete).toHaveBeenCalled();
    expect(calls[0]).toBe("event");
    expect(calls[1]).toBe("note");
    expect(calls.indexOf("note")).toBeLessThan(calls.indexOf("chunks"));
    expect(calls[calls.length - 1]).toBe("blob");
    expect(blobDelete).toHaveBeenCalledWith(KEY);
  });

  it("keeps the blob when another FILE note of the same owner shares the storageKey", async () => {
    findOneMock.mockResolvedValue(makeNote());
    noteExists.mockResolvedValue({ _id: "other" });
    const res = await del();
    expect(res.status).toBe(200);
    expect(noteExists).toHaveBeenCalledWith({
      storageKey: KEY,
      sourceType: "file",
      userId: "user_123",
      _id: { $ne: ID },
    });
    expect(blobDelete).not.toHaveBeenCalled();
  });

  it("deletes the blob when only a url-type note (any user) shares the key, because the query excludes them", async () => {
    findOneMock.mockResolvedValue(makeNote());
    // Simulate the DB: a url note by another user matches the key but not the filter.
    const docs = [{ _id: "u1", userId: "attacker", sourceType: "url", storageKey: KEY }];
    noteExists.mockImplementation(async (f: Record<string, unknown>) =>
      docs.find(
        (d) =>
          d.storageKey === f.storageKey &&
          d.sourceType === f.sourceType &&
          d.userId === f.userId &&
          d._id !== (f._id as { $ne: string }).$ne
      ) ?? null
    );
    const res = await del();
    expect(res.status).toBe(200);
    expect(blobDelete).toHaveBeenCalledWith(KEY);
  });

  it("never touches blob storage for url notes", async () => {
    findOneMock.mockResolvedValue(makeNote({ sourceType: "url", storageKey: "https://example.com/" }));
    const res = await del();
    expect(res.status).toBe(200);
    expect(blobDelete).not.toHaveBeenCalled();
  });

  it("continues when the NOTE_DELETED send fails", async () => {
    findOneMock.mockResolvedValue(makeNote());
    sendMock.mockRejectedValue(new Error("down"));
    const res = await del();
    expect(res.status).toBe(200);
    expect(noteDeleteOne).toHaveBeenCalled();
  });

  it("still returns 200 when the blob delete throws", async () => {
    findOneMock.mockResolvedValue(makeNote());
    blobDelete.mockRejectedValue(new Error("blob down"));
    const res = await del();
    expect(res.status).toBe(200);
    expect(noteDeleteOne).toHaveBeenCalled();
  });
});
