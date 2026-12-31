import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@clerk/nextjs/server", () => ({ auth: vi.fn() }));
vi.mock("@/lib/db", () => ({ connectDB: vi.fn().mockResolvedValue(undefined) }));

/** Mongoose-style query: chainable .select().lean() resolving to `value`. */
function query<T>(value: T) {
  const q = { select: vi.fn(() => q), lean: vi.fn(async () => value) };
  return q;
}

const noteFindOne = vi.fn();
const chunkFindOne = vi.fn();
vi.mock("@/models/note.model", () => ({ Note: { findOne: (...a: unknown[]) => noteFindOne(...a) } }));
vi.mock("@/models/chunk.model", () => ({ Chunk: { findOne: (...a: unknown[]) => chunkFindOne(...a) } }));

import { auth } from "@clerk/nextjs/server";
import { GET } from "./route";

const ID = "507f1f77bcf86cd799439011";
const CHUNK = "507f1f77bcf86cd799439022";
const KEY = "https://blob.vercel-storage.com/notes/x.pdf";
const NOTE = { _id: ID, storageKey: KEY, title: "Lecture 1", ingestVersion: 2 };

function get(id = ID, search = "") {
  return GET(new Request(`http://localhost/api/notes/${id}/passage${search}`), { params: Promise.resolve({ id }) });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(auth).mockResolvedValue({ userId: "user_123" } as never);
  noteFindOne.mockReturnValue(query(NOTE));
  chunkFindOne.mockReturnValue(query({ text: "full chunk", loc: { kind: "page", start: 3, end: 4, label: "pp. 3–4" } }));
});

describe("GET /api/notes/[id]/passage", () => {
  it("401 when signed out", async () => {
    vi.mocked(auth).mockResolvedValue({ userId: null } as never);
    expect((await get()).status).toBe(401);
  });

  it("400 for a malformed note id", async () => {
    expect((await get("bad")).status).toBe(400);
  });

  it("400 for a malformed chunk id", async () => {
    expect((await get(ID, "?chunk=nope")).status).toBe(400);
  });

  it("404 for a missing or foreign note; the lookup is owner-scoped to ready PDFs", async () => {
    noteFindOne.mockReturnValue(query(null));
    expect((await get()).status).toBe(404);
    expect(noteFindOne).toHaveBeenCalledWith({ _id: ID, userId: "user_123", fileType: "pdf", status: "ready" });
  });

  it("returns fileUrl and title with null text/page when no chunk is asked for", async () => {
    const res = await get();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ fileUrl: KEY, title: "Lecture 1", text: null, page: null });
    expect(chunkFindOne).not.toHaveBeenCalled();
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
  });

  it("returns the chunk's text and page for a live chunk of this note", async () => {
    const res = await get(ID, `?chunk=${CHUNK}`);
    expect(chunkFindOne).toHaveBeenCalledWith({ _id: CHUNK, noteId: ID, userId: "user_123", ingestVersion: 2 });
    expect(await res.json()).toEqual({ fileUrl: KEY, title: "Lecture 1", text: "full chunk", page: { start: 3, end: 4 } });
  });

  it("nulls text and page for a stale or foreign chunk (still 200)", async () => {
    chunkFindOne.mockReturnValue(query(null));
    const res = await get(ID, `?chunk=${CHUNK}`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ fileUrl: KEY, title: "Lecture 1", text: null, page: null });
  });
});
