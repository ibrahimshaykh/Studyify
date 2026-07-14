import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db", () => ({ connectDB: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/lib/text-extraction", () => ({ extractNoteText: vi.fn() }));

const sendMock = vi.fn().mockResolvedValue(undefined);
vi.mock("@/inngest/client", () => ({
  inngest: {
    send: (...args: unknown[]) => sendMock(...args),
    createFunction: vi.fn(() => ({})),
  },
  NOTE_UPLOADED_EVENT: "note/uploaded",
  NOTE_TEXT_EXTRACTED_EVENT: "note/text-extracted",
}));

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
    sendMock.mockResolvedValue(undefined);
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
    fetchMock.mockResolvedValue({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) });
    vi.mocked(extractNoteText).mockResolvedValue("extracted text");

    const { runExtraction } = await import("./extract-note-text");
    const note = await runExtraction({ noteId: "507f1f77bcf86cd799439011" });

    expect(fetchMock).toHaveBeenCalledWith("https://blob.vercel-storage.com/notes/x.pdf");
    expect(note).not.toBeNull();
    if (!note) throw new Error("unreachable");
    expect(note.status).toBe("ready");
    expect(note.extractedText).toBe("extracted text");
    expect(saveMock).toHaveBeenCalled();
  });

  it("sends a note/text-extracted event with the note's id on success", async () => {
    const { extractNoteText } = await import("@/lib/text-extraction");
    findByIdMock.mockResolvedValue({
      _id: "507f1f77bcf86cd799439011",
      fileType: "pdf",
      storageKey: "https://blob.vercel-storage.com/notes/x.pdf",
      save: saveMock,
    });
    fetchMock.mockResolvedValue({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) });
    vi.mocked(extractNoteText).mockResolvedValue("extracted text");

    const { runExtraction } = await import("./extract-note-text");
    await runExtraction({ noteId: "507f1f77bcf86cd799439011" });

    expect(sendMock).toHaveBeenCalledWith({
      name: "note/text-extracted",
      data: { noteId: "507f1f77bcf86cd799439011" },
    });
  });

  it("marks the note failed and rethrows when extraction fails, so Inngest retries", async () => {
    const { extractNoteText } = await import("@/lib/text-extraction");
    findByIdMock.mockResolvedValue({
      _id: "507f1f77bcf86cd799439011",
      fileType: "pdf",
      storageKey: "https://blob.vercel-storage.com/notes/x.pdf",
      save: saveMock,
    });
    fetchMock.mockResolvedValue({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) });
    vi.mocked(extractNoteText).mockRejectedValue(new Error("ocr crashed"));

    const { runExtraction } = await import("./extract-note-text");
    await expect(runExtraction({ noteId: "507f1f77bcf86cd799439011" })).rejects.toThrow(
      "ocr crashed"
    );
    expect(saveMock).toHaveBeenCalled();
  });

  it("marks the note failed and never calls extractNoteText when the fetch response is not ok", async () => {
    const { extractNoteText } = await import("@/lib/text-extraction");
    const note = {
      _id: "507f1f77bcf86cd799439011",
      fileType: "pdf",
      storageKey: "https://blob.vercel-storage.com/notes/x.pdf",
      status: "processing",
      save: saveMock,
    };
    findByIdMock.mockResolvedValue(note);
    fetchMock.mockResolvedValue({ ok: false, status: 404, statusText: "Not Found" });

    const { runExtraction } = await import("./extract-note-text");
    await expect(runExtraction({ noteId: "507f1f77bcf86cd799439011" })).rejects.toThrow(
      "Failed to fetch note file: 404 Not Found"
    );
    expect(note.status).toBe("failed");
    expect(saveMock).toHaveBeenCalled();
    expect(extractNoteText).not.toHaveBeenCalled();
  });
});
