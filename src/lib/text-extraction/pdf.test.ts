import { describe, it, expect, vi } from "vitest";

// NOTE: the task brief's original mock targeted `pdf-parse/lib/pdf-parse.js`
// (the pdf-parse v1 legacy function API). The installed dependency is
// pdf-parse@2.4.5, which replaced that with a class-based `PDFParse` API and
// no longer exposes a `./lib/pdf-parse.js` subpath at all (its package.json
// `exports` map only lists ".", "./worker", "./node"). Importing the v1 path
// fails to resolve regardless of mocking, so both the implementation and this
// test were adapted to mock the real `PDFParse` class instead.
const getTextMock = vi.fn();
const destroyMock = vi.fn();
class MockPDFParse {
  getText = getTextMock;
  destroy = destroyMock;
}
vi.mock("pdf-parse", () => ({ PDFParse: MockPDFParse }));

const ocrPdfBufferMock = vi.fn().mockResolvedValue("ocr fallback text");
vi.mock("./ocr", () => ({ ocrPdfBuffer: ocrPdfBufferMock }));

describe("extractPdfText", () => {
  it("returns the text layer when it has real content", async () => {
    getTextMock.mockResolvedValue({ text: "A real paragraph of lecture notes text here." });
    const { extractPdfText } = await import("./pdf");
    const result = await extractPdfText(Buffer.from("fake pdf"));
    expect(result).toBe("A real paragraph of lecture notes text here.");
    expect(ocrPdfBufferMock).not.toHaveBeenCalled();
  });

  it("falls back to OCR when the text layer is too short (scanned PDF)", async () => {
    getTextMock.mockResolvedValue({ text: "  " });
    const { extractPdfText } = await import("./pdf");
    const result = await extractPdfText(Buffer.from("fake scanned pdf"));
    expect(result).toBe("ocr fallback text");
    expect(ocrPdfBufferMock).toHaveBeenCalled();
  });
});
