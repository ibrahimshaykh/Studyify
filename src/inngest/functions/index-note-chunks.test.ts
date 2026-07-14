import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db", () => ({ connectDB: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/lib/rag/chunk", () => ({ chunkText: vi.fn() }));
vi.mock("@/lib/embeddings", () => ({ embedBatch: vi.fn() }));

const findByIdMock = vi.fn();
vi.mock("@/models/note.model", () => ({
  Note: { findById: (...args: unknown[]) => findByIdMock(...args) },
}));

const deleteManyMock = vi.fn().mockResolvedValue(undefined);
const insertManyMock = vi.fn().mockResolvedValue(undefined);
vi.mock("@/models/chunk.model", () => ({
  Chunk: {
    deleteMany: (...args: unknown[]) => deleteManyMock(...args),
    insertMany: (...args: unknown[]) => insertManyMock(...args),
  },
}));

describe("indexNoteChunks handler", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("does nothing if the note no longer exists", async () => {
    findByIdMock.mockResolvedValue(null);
    const { runIndexing } = await import("./index-note-chunks");
    await runIndexing({ noteId: "507f1f77bcf86cd799439011" });
    expect(insertManyMock).not.toHaveBeenCalled();
  });

  it("clears existing chunks and stores nothing when there's no extractable text", async () => {
    const { chunkText } = await import("@/lib/rag/chunk");
    findByIdMock.mockResolvedValue({
      _id: "507f1f77bcf86cd799439011",
      userId: "user_123",
      extractedText: "",
    });
    vi.mocked(chunkText).mockReturnValue([]);

    const { runIndexing } = await import("./index-note-chunks");
    await runIndexing({ noteId: "507f1f77bcf86cd799439011" });

    expect(deleteManyMock).toHaveBeenCalledWith({ noteId: "507f1f77bcf86cd799439011" });
    expect(insertManyMock).not.toHaveBeenCalled();
  });

  it("chunks, embeds, and stores Chunk documents scoped to the note's user", async () => {
    const { chunkText } = await import("@/lib/rag/chunk");
    const { embedBatch } = await import("@/lib/embeddings");
    findByIdMock.mockResolvedValue({
      _id: "507f1f77bcf86cd799439011",
      userId: "user_123",
      extractedText: "some real extracted text",
    });
    vi.mocked(chunkText).mockReturnValue(["chunk one", "chunk two"]);
    vi.mocked(embedBatch).mockResolvedValue([
      [0.1, 0.2],
      [0.3, 0.4],
    ]);

    const { runIndexing } = await import("./index-note-chunks");
    await runIndexing({ noteId: "507f1f77bcf86cd799439011" });

    expect(deleteManyMock).toHaveBeenCalledWith({ noteId: "507f1f77bcf86cd799439011" });
    expect(insertManyMock).toHaveBeenCalledWith([
      {
        userId: "user_123",
        noteId: "507f1f77bcf86cd799439011",
        chunkIndex: 0,
        text: "chunk one",
        embedding: [0.1, 0.2],
      },
      {
        userId: "user_123",
        noteId: "507f1f77bcf86cd799439011",
        chunkIndex: 1,
        text: "chunk two",
        embedding: [0.3, 0.4],
      },
    ]);
  });
});
