import { describe, it, expect, vi } from "vitest";

const seg = (t: string) => [{ text: t, loc: { kind: "none" as const, label: "" } }];
vi.mock("./txt", () => ({ extractTxtSegments: vi.fn(() => seg("txt result")) }));
vi.mock("./pdf", () => ({ extractPdfSegments: vi.fn(async () => seg("pdf result")) }));
vi.mock("./office", () => ({
  extractPptxSegments: vi.fn(() => seg("pptx result")),
  extractDocxSegments: vi.fn(() => seg("docx result")),
}));
vi.mock("./ocr", () => ({ ocrImageSegments: vi.fn(async () => seg("image ocr result")) }));

describe("extractSegments", () => {
  it("dispatches to the right extractor for each file type", async () => {
    const { extractSegments } = await import("./index");
    const buf = Buffer.from("x");
    expect((await extractSegments("txt", buf))[0].text).toBe("txt result");
    expect((await extractSegments("pdf", buf))[0].text).toBe("pdf result");
    expect((await extractSegments("pptx", buf))[0].text).toBe("pptx result");
    expect((await extractSegments("docx", buf))[0].text).toBe("docx result");
    expect((await extractSegments("image", buf))[0].text).toBe("image ocr result");
  });

  it("throws UNSUPPORTED_FILE for csv and html", async () => {
    const { extractSegments } = await import("./index");
    for (const t of ["csv", "html"] as const) {
      await expect(extractSegments(t, Buffer.from("x"))).rejects.toMatchObject({
        code: "UNSUPPORTED_FILE",
      });
    }
  });

  it("extractNoteText joins segment texts with blank lines", async () => {
    const { extractNoteText } = await import("./index");
    expect(await extractNoteText("txt", Buffer.from("x"))).toBe("txt result");
  });
});
