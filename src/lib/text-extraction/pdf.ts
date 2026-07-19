import { ocrPdfBuffer } from "./ocr";

// Below this many characters from a PDF's text layer, we assume it's a scan
// (images of pages) and fall back to OCR.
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

export async function extractPdfText(buffer: Buffer): Promise<string> {
  await ensureDomMatrixPolyfill();
  const { PDFParse } = await import("pdf-parse");
  const parser = new PDFParse({ data: buffer });
  try {
    const result = await parser.getText();
    const text = (result.text || "").trim();
    if (text.length >= MIN_PDF_TEXT) return text;
    return await ocrPdfBuffer(buffer);
  } finally {
    await parser.destroy();
  }
}
