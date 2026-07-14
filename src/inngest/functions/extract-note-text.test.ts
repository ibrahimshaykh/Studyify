import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db", () => ({ connectDB: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/lib/text-extraction", () => ({ extractNoteText: vi.fn() }));

const saveMock = vi.fn().mockResolvedValue(undefined);
const findByIdMock = vi.fn();
vi.mock("@/models/note.model", () => ({
  Note: { findById: (...args: unknown[]) => findByIdMock(...args) },
}));

const fetchMock = vi.fn();
vi.stubGlobal("fetch", fetchMock);

describe("extractNoteTextFn handler", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    saveMock.mockResolvedValue(undefined);
  });

  it("does nothing if the note no longer exists", async () => {
    findByIdMock.mockResolvedValue(null);
    const { runExtraction } = await import("./extract-note-text");
    await runExtraction({ noteId: "507f1f77bcf86cd799439011" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("fetches the blob, extracts text, and marks the note ready", async () => {
    const { extractNoteText } = await import("@/lib/text-extraction");
    findByIdMock.mockResolvedValue({
      _id: "507f1f77bcf86cd799439011",
      fileType: "pdf",
      storageKey: "https://blob.vercel-storage.com/notes/x.pdf",
      save: saveMock,
    });
    fetchMock.mockResolvedValue({ arrayBuffer: async () => new ArrayBuffer(8) });
    vi.mocked(extractNoteText).mockResolvedValue("extracted text");

    const { runExtraction } = await import("./extract-note-text");
    const note = await runExtraction({ noteId: "507f1f77bcf86cd799439011" });

    expect(fetchMock).toHaveBeenCalledWith("https://blob.vercel-storage.com/notes/x.pdf");
    expect(note.status).toBe("ready");
    expect(note.extractedText).toBe("extracted text");
    expect(saveMock).toHaveBeenCalled();
  });

  it("marks the note failed and rethrows when extraction fails, so Inngest retries", async () => {
    const { extractNoteText } = await import("@/lib/text-extraction");
    findByIdMock.mockResolvedValue({
      _id: "507f1f77bcf86cd799439011",
      fileType: "pdf",
      storageKey: "https://blob.vercel-storage.com/notes/x.pdf",
      save: saveMock,
    });
    fetchMock.mockResolvedValue({ arrayBuffer: async () => new ArrayBuffer(8) });
    vi.mocked(extractNoteText).mockRejectedValue(new Error("ocr crashed"));

    const { runExtraction } = await import("./extract-note-text");
    await expect(runExtraction({ noteId: "507f1f77bcf86cd799439011" })).rejects.toThrow(
      "ocr crashed"
    );
    expect(saveMock).toHaveBeenCalled();
  });
});
