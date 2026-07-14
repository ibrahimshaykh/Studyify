import { describe, it, expect, vi } from "vitest";

vi.mock("./txt", () => ({ extractTxtText: vi.fn(() => "txt result") }));
vi.mock("./pdf", () => ({ extractPdfText: vi.fn(async () => "pdf result") }));
vi.mock("./office", () => ({
  extractPptxText: vi.fn(() => "pptx result"),
  extractDocxText: vi.fn(() => "docx result"),
}));
vi.mock("./ocr", () => ({ ocrImageBuffer: vi.fn(async () => "image ocr result") }));

describe("extractNoteText", () => {
  it("dispatches to the right extractor for each file type", async () => {
    const { extractNoteText } = await import("./index");
    const buf = Buffer.from("x");
    expect(await extractNoteText("txt", buf)).toBe("txt result");
    expect(await extractNoteText("pdf", buf)).toBe("pdf result");
    expect(await extractNoteText("pptx", buf)).toBe("pptx result");
    expect(await extractNoteText("docx", buf)).toBe("docx result");
    expect(await extractNoteText("image", buf)).toBe("image ocr result");
  });
});
