// src/lib/rag/retrieve.test.ts
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/embeddings", () => ({
  embed: vi.fn().mockResolvedValue([1, 0, 0]),
  cosineSim: vi.fn((a: number[], b: number[]) => {
    // simple real dot-product for these test vectors (all unit-length on one axis)
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  }),
}));

const aggregateMock = vi.fn();
const findMock = vi.fn();
vi.mock("@/models/chunk.model", () => ({
  Chunk: {
    aggregate: (...args: unknown[]) => aggregateMock(...args),
    find: (...args: unknown[]) => findMock(...args),
  },
}));

vi.mock("@/models/note.model", () => ({
  Note: { find: vi.fn().mockReturnValue({ select: vi.fn().mockResolvedValue([]) }) },
}));

describe("retrieve", () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns an empty array for an empty query", async () => {
    const { retrieve } = await import("./retrieve");
    expect(await retrieve("user_123", "   ")).toEqual([]);
  });

  it("uses Atlas $vectorSearch when it succeeds, filtering by userId as a plain string", async () => {
    aggregateMock.mockResolvedValue([
      { text: "atlas hit", noteId: "note1", score: 0.9 }, // pre-converted score (see retrieve.ts's *2-1 note)
    ]);
    const { retrieve } = await import("./retrieve");
    const hits = await retrieve("user_123", "what is photosynthesis", 5);

    const pipeline = aggregateMock.mock.calls[0][0];
    expect(pipeline[0].$vectorSearch.filter).toEqual({ userId: "user_123" });
    expect(hits.length).toBeGreaterThan(0);
  });

  it("cross-checks with in-memory search when Atlas succeeds but returns zero results, and uses those hits if real matches exist", async () => {
    // This is the exact failure mode of a missing/misconfigured Atlas index
    // (e.g. userId not declared as a filter field): $vectorSearch resolves
    // successfully with an empty array instead of throwing, so the
    // exception-based fallback never engages.
    aggregateMock.mockResolvedValue([]);
    findMock.mockReturnValue({
      select: vi.fn().mockResolvedValue([{ text: "real match", noteId: "note1", embedding: [1, 0, 0] }]),
    });

    const { retrieve } = await import("./retrieve");
    const hits = await retrieve("user_123", "relevant query", 5);

    expect(aggregateMock).toHaveBeenCalled();
    expect(findMock).toHaveBeenCalledWith({ userId: "user_123" });
    expect(hits[0].text).toBe("real match");
  });

  it("returns no hits when both Atlas and the in-memory cross-check genuinely find nothing", async () => {
    aggregateMock.mockResolvedValue([]);
    findMock.mockReturnValue({ select: vi.fn().mockResolvedValue([]) });

    const { retrieve } = await import("./retrieve");
    expect(await retrieve("user_123", "anything", 5)).toEqual([]);
  });

  it("falls back to in-memory scoring when Atlas $vectorSearch throws", async () => {
    aggregateMock.mockRejectedValue(new Error("$vectorSearch index not found"));
    findMock.mockReturnValue({
      select: vi.fn().mockResolvedValue([
        { text: "relevant chunk", noteId: "note1", embedding: [1, 0, 0] },
        { text: "irrelevant chunk", noteId: "note2", embedding: [0, 1, 0] },
      ]),
    });

    const { retrieve } = await import("./retrieve");
    const hits = await retrieve("user_123", "relevant query", 5);

    expect(hits[0].text).toBe("relevant chunk");
    expect(findMock).toHaveBeenCalledWith({ userId: "user_123" });
  });
});

describe("listNoteTitles", () => {
  it("returns every ready note's id and title, regardless of query relevance", async () => {
    const { Note } = await import("@/models/note.model");
    vi.mocked(Note.find).mockReturnValue({
      select: vi.fn().mockResolvedValue([
        { _id: "note1", title: "Biology Lecture 1" },
        { _id: "note2", title: "Chemistry Basics" },
      ]),
    } as never);

    const { listNoteTitles } = await import("./retrieve");
    const titles = await listNoteTitles("user_123");

    expect(Note.find).toHaveBeenCalledWith({ userId: "user_123", status: "ready" });
    expect(titles).toEqual([
      { noteId: "note1", title: "Biology Lecture 1" },
      { noteId: "note2", title: "Chemistry Basics" },
    ]);
  });

  it("returns an empty array when the user has no ready notes", async () => {
    const { Note } = await import("@/models/note.model");
    vi.mocked(Note.find).mockReturnValue({ select: vi.fn().mockResolvedValue([]) } as never);

    const { listNoteTitles } = await import("./retrieve");
    expect(await listNoteTitles("user_123")).toEqual([]);
  });
});

describe("getFullNotesContext", () => {
  it("returns full extracted text for every ready note when the corpus is small enough", async () => {
    const { Note } = await import("@/models/note.model");
    vi.mocked(Note.find).mockReturnValue({
      select: vi.fn().mockResolvedValue([
        { _id: "note1", title: "1.pdf", extractedText: "Page 1 content. Page 2 content." },
        { _id: "note2", title: "Chemistry Basics", extractedText: "Atoms and molecules." },
      ]),
    } as never);

    const { getFullNotesContext } = await import("./retrieve");
    const context = await getFullNotesContext("user_123");

    expect(Note.find).toHaveBeenCalledWith({ userId: "user_123", status: "ready" });
    expect(context).toEqual([
      { noteId: "note1", title: "1.pdf", text: "Page 1 content. Page 2 content." },
      { noteId: "note2", title: "Chemistry Basics", text: "Atoms and molecules." },
    ]);
  });

  it("returns null when the user has no ready notes", async () => {
    const { Note } = await import("@/models/note.model");
    vi.mocked(Note.find).mockReturnValue({ select: vi.fn().mockResolvedValue([]) } as never);

    const { getFullNotesContext } = await import("./retrieve");
    expect(await getFullNotesContext("user_123")).toBeNull();
  });

  it("returns null when the combined corpus is too large to fit in context", async () => {
    const { Note } = await import("@/models/note.model");
    vi.mocked(Note.find).mockReturnValue({
      select: vi.fn().mockResolvedValue([{ _id: "note1", title: "Huge.pdf", extractedText: "x".repeat(70_000) }]),
    } as never);

    const { getFullNotesContext } = await import("./retrieve");
    expect(await getFullNotesContext("user_123")).toBeNull();
  });
});

describe("sourcesFromHits", () => {
  it("returns unique note titles, looked up from Note, preserving best-first order", async () => {
    const { Note } = await import("@/models/note.model");
    vi.mocked(Note.find).mockReturnValue({
      select: vi.fn().mockResolvedValue([
        { _id: "note1", title: "Biology Lecture 1" },
        { _id: "note2", title: "Chemistry Basics" },
      ]),
    } as never);

    const { sourcesFromHits } = await import("./retrieve");
    const sources = await sourcesFromHits([
      { text: "a", noteId: "note1", score: 0.9 },
      { text: "b", noteId: "note1", score: 0.8 }, // duplicate noteId, should be deduped
      { text: "c", noteId: "note2", score: 0.5 },
    ]);

    expect(sources).toEqual([
      { noteId: "note1", noteName: "Biology Lecture 1" },
      { noteId: "note2", noteName: "Chemistry Basics" },
    ]);
  });
});
