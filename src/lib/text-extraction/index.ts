import type { NoteFileType } from "@/lib/validators/note.schema";

// Each extractor is imported lazily, only when a file of that type is
// actually being processed. Front-loading them crashed the whole
// /api/inngest route on Vercel: pdfjs references DOM globals at import
// time, so one bad import 500'd every request to the route — blocking
// both Inngest's sync handshake and all note processing.
export async function extractNoteText(
  fileType: NoteFileType,
  buffer: Buffer
): Promise<string> {
  switch (fileType) {
    case "txt":
      return (await import("./txt")).extractTxtText(buffer);
    case "pdf":
      return (await import("./pdf")).extractPdfText(buffer);
    case "pptx":
      return (await import("./office")).extractPptxText(buffer);
    case "docx":
      return (await import("./office")).extractDocxText(buffer);
    case "image":
      return (await import("./ocr")).ocrImageBuffer(buffer);
    case "csv":
    case "html":
      throw new Error("unsupported here"); // replaced by the segment-based extractors
  }
}
