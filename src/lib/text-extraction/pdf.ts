import type { Segment } from "@/lib/rag/types";
import { normalizeText } from "./normalize";
import { ocrPdfPages } from "./ocr";

// Below this many characters from a PDF's whole text layer, we assume it's a
// scan (images of pages) and fall back to OCR.
const MIN_PDF_TEXT = 20;

// pdf-parse (via pdfjs-dist) references DOMMatrix, a browser-only global
// Node doesn't provide. @napi-rs/canvas supplies a compatible one, but
// nothing installs it globally by default -- without this, parsing crashes
// with "DOMMatrix is not defined" on every server-side PDF.
async function ensureDomMatrixPolyfill() {
  if (typeof globalThis.DOMMatrix === "undefined") {
    const { DOMMatrix } = await import("@napi-rs/canvas");
    globalThis.DOMMatrix = DOMMatrix as unknown as typeof globalThis.DOMMatrix;
  }
}

function pageSegments(texts: string[], nums?: number[]): Segment[] {
  const out: Segment[] = [];
  texts.forEach((raw, i) => {
    const text = normalizeText(raw);
    if (!text) return;
    const n = nums?.[i] ?? i + 1;
    out.push({ text, loc: { kind: "page", start: n, end: n, label: `p. ${n}` } });
  });
  return out;
}

export async function extractPdfSegments(buffer: Buffer): Promise<Segment[]> {
  await ensureDomMatrixPolyfill();
  const { PDFParse } = await import("pdf-parse");
  const parser = new PDFParse({ data: buffer });
  try {
    // TextResult.pages: { num: number; text: string }[]
    const result = await parser.getText();
    const pages = result.pages ?? [];
    const total = pages.reduce((n, p) => n + (p.text || "").trim().length, 0);
    if (total >= MIN_PDF_TEXT) {
      return pageSegments(pages.map((p) => p.text || ""), pages.map((p) => p.num));
    }
    return pageSegments(await ocrPdfPages(buffer));
  } finally {
    await parser.destroy();
  }
}
