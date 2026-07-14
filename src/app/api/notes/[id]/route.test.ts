import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@clerk/nextjs/server", () => ({ auth: vi.fn() }));
vi.mock("@/lib/db", () => ({ connectDB: vi.fn().mockResolvedValue(undefined) }));

const findByIdMock = vi.fn();
vi.mock("@/models/note.model", () => ({
  Note: { findById: (...args: unknown[]) => findByIdMock(...args) },
}));

vi.mock("@/lib/blob", () => ({ deleteNoteFile: vi.fn().mockResolvedValue(undefined) }));

const deleteOneMock = vi.fn().mockResolvedValue(undefined);
vi.mock("@/models/summary.model", () => ({
  Summary: { deleteOne: (...args: unknown[]) => deleteOneMock(...args) },
}));
vi.mock("@/models/quiz.model", () => ({
  Quiz: { deleteOne: (...args: unknown[]) => deleteOneMock(...args) },
}));
vi.mock("@/models/chunk.model", () => ({
  Chunk: { deleteMany: (...args: unknown[]) => deleteOneMock(...args) },
}));

const deleteOneNoteMock = vi.fn().mockResolvedValue(undefined);

import { auth } from "@clerk/nextjs/server";
import { GET, DELETE } from "./route";

function ctx(id: string) {
  return { params: Promise.resolve({ id }) };
}

describe("GET /api/notes/[id]", () => {
  beforeEach(() => {
    vi.mocked(auth).mockResolvedValue({ userId: "user_123" } as never);
  });

  it("returns 400 for a malformed id", async () => {
    const res = await GET(new Request("http://localhost/api/notes/not-an-id"), ctx("not-an-id"));
    expect(res.status).toBe(400);
  });

  it("returns 404 when the note doesn't exist", async () => {
    findByIdMock.mockResolvedValue(null);
    const res = await GET(
      new Request("http://localhost/api/notes/507f1f77bcf86cd799439011"),
      ctx("507f1f77bcf86cd799439011")
    );
    expect(res.status).toBe(404);
  });

  it("returns 403 when the note belongs to a different user", async () => {
    findByIdMock.mockResolvedValue({ userId: "someone_else" });
    const res = await GET(
      new Request("http://localhost/api/notes/507f1f77bcf86cd799439011"),
      ctx("507f1f77bcf86cd799439011")
    );
    expect(res.status).toBe(403);
  });

  it("returns the note when it exists and belongs to the caller", async () => {
    findByIdMock.mockResolvedValue({ userId: "user_123", title: "Lecture 1" });
    const res = await GET(
      new Request("http://localhost/api/notes/507f1f77bcf86cd799439011"),
      ctx("507f1f77bcf86cd799439011")
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.note.title).toBe("Lecture 1");
  });
});

describe("DELETE /api/notes/[id]", () => {
  beforeEach(() => {
    vi.mocked(auth).mockResolvedValue({ userId: "user_123" } as never);
  });

  it("returns 400 for a malformed id", async () => {
    const res = await DELETE(new Request("http://localhost/api/notes/bad", { method: "DELETE" }), ctx("bad"));
    expect(res.status).toBe(400);
  });

  it("returns 404 when the note doesn't exist", async () => {
    findByIdMock.mockResolvedValue(null);
    const res = await DELETE(
      new Request("http://localhost/api/notes/507f1f77bcf86cd799439011", { method: "DELETE" }),
      ctx("507f1f77bcf86cd799439011")
    );
    expect(res.status).toBe(404);
  });

  it("returns 403 when the note belongs to a different user", async () => {
    findByIdMock.mockResolvedValue({ userId: "someone_else" });
    const res = await DELETE(
      new Request("http://localhost/api/notes/507f1f77bcf86cd799439011", { method: "DELETE" }),
      ctx("507f1f77bcf86cd799439011")
    );
    expect(res.status).toBe(403);
  });

  it("deletes the blob, the note, and cascades to summary/quiz/chunks", async () => {
    const { deleteNoteFile } = await import("@/lib/blob");
    findByIdMock.mockResolvedValue({
      _id: "507f1f77bcf86cd799439011",
      userId: "user_123",
      storageKey: "https://blob.vercel-storage.com/notes/x.pdf",
      deleteOne: deleteOneNoteMock,
    });

    const res = await DELETE(
      new Request("http://localhost/api/notes/507f1f77bcf86cd799439011", { method: "DELETE" }),
      ctx("507f1f77bcf86cd799439011")
    );
    expect(res.status).toBe(200);
    expect(deleteNoteFile).toHaveBeenCalledWith("https://blob.vercel-storage.com/notes/x.pdf");
    expect(deleteOneNoteMock).toHaveBeenCalled();
  });

  it("deletes dependents before the note itself", async () => {
    const callOrder: string[] = [];
    deleteOneNoteMock.mockImplementation(async () => {
      callOrder.push("note");
    });
    deleteOneMock.mockImplementation(async () => {
      callOrder.push("dependent");
    });
    findByIdMock.mockResolvedValue({
      _id: "507f1f77bcf86cd799439011",
      userId: "user_123",
      storageKey: "https://blob.vercel-storage.com/notes/x.pdf",
      deleteOne: deleteOneNoteMock,
    });

    await DELETE(
      new Request("http://localhost/api/notes/507f1f77bcf86cd799439011", { method: "DELETE" }),
      ctx("507f1f77bcf86cd799439011")
    );

    expect(callOrder[0]).toBe("dependent");
    expect(callOrder[callOrder.length - 1]).toBe("note");
  });
});
