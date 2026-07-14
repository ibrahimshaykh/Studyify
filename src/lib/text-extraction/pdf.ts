import { PDFParse } from "pdf-parse";
import { ocrPdfBuffer } from "./ocr";

// Below this many characters from a PDF's text layer, we assume it's a scan
// (images of pages) and fall back to OCR.
const MIN_PDF_TEXT = 20;

export async function extractPdfText(buffer: Buffer): Promise<string> {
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
