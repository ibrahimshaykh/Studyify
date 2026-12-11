import { describe, it, expect, vi, beforeEach } from "vitest";

// pdf-parse v2 exposes a class-based `PDFParse`; getText() resolves to a
// TextResult with `pages: { num, text }[]` (see TextResult.d.ts).
const getTextMock = vi.fn();
const destroyMock = vi.fn();
class MockPDFParse {
  getText = getTextMock;
  destroy = destroyMock;
}
vi.mock("pdf-parse", () => ({ PDFParse: MockPDFParse }));

const ocrPdfPagesMock = vi.fn();
vi.mock("./ocr", () => ({ ocrPdfPages: ocrPdfPagesMock }));

beforeEach(() => {
  getTextMock.mockReset();
  ocrPdfPagesMock.mockReset();
});

describe("extractPdfSegments", () => {
  it("returns one segment per page labelled p. n", async () => {
    getTextMock.mockResolvedValue({
      text: "x",
      pages: [1, 2, 3].map((n) => ({ num: n, text: `Real lecture text on page number ${n}.` })),
    });
    const { extractPdfSegments } = await import("./pdf");
    const segs = await extractPdfSegments(Buffer.from("pdf"));
    expect(segs.map((s) => s.loc)).toEqual([
      { kind: "page", start: 1, end: 1, label: "p. 1" },
      { kind: "page", start: 2, end: 2, label: "p. 2" },
      { kind: "page", start: 3, end: 3, label: "p. 3" },
    ]);
    expect(segs[1].text).toBe("Real lecture text on page number 2.");
    expect(ocrPdfPagesMock).not.toHaveBeenCalled();
    expect(destroyMock).toHaveBeenCalled();
  });

  it("falls back to per-page OCR when the text layer is too short", async () => {
    getTextMock.mockResolvedValue({
      text: " ",
      pages: [
        { num: 1, text: " " },
        { num: 2, text: "" },
      ],
    });
    ocrPdfPagesMock.mockResolvedValue(["ocr one", "", "ocr three"]);
    const { extractPdfSegments } = await import("./pdf");
    const segs = await extractPdfSegments(Buffer.from("scan"));
    expect(segs).toEqual([
      { text: "ocr one", loc: { kind: "page", start: 1, end: 1, label: "p. 1" } },
      { text: "ocr three", loc: { kind: "page", start: 3, end: 3, label: "p. 3" } },
    ]);
  });

  it("drops blank pages that have a text layer elsewhere", async () => {
    getTextMock.mockResolvedValue({
      text: "x",
      pages: [
        { num: 1, text: "A real paragraph of lecture notes here." },
        { num: 2, text: "  " },
      ],
    });
    const { extractPdfSegments } = await import("./pdf");
    expect(await extractPdfSegments(Buffer.from("p"))).toHaveLength(1);
  });
});
