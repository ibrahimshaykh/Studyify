import type { NoteFileType } from "@/lib/validators/note.schema";
import { IngestError } from "@/lib/rag/errors";
import type { Segment } from "@/lib/rag/types";

// Each extractor is imported lazily, only when a file of that type is
// actually being processed. Front-loading them crashed the whole
// /api/inngest route on Vercel: pdfjs references DOM globals at import
// time, so one bad import 500'd every request to the route — blocking
// both Inngest's sync handshake and all note processing.
//
// csv and html are NOT handled here: ingestion calls the CSV / URL
// extractors directly.
export async function extractSegments(
  fileType: NoteFileType,
  buffer: Buffer
): Promise<Segment[]> {
  switch (fileType) {
    case "txt":
      return (await import("./txt")).extractTxtSegments(buffer);
    case "pdf":
      return (await import("./pdf")).extractPdfSegments(buffer);
    case "pptx":
      return (await import("./office")).extractPptxSegments(buffer);
    case "docx":
      return (await import("./office")).extractDocxSegments(buffer);
    case "image":
      return (await import("./ocr")).ocrImageSegments(buffer);
    case "csv":
    case "html":
      throw new IngestError("UNSUPPORTED_FILE", `${fileType} is not handled by extractSegments`);
  }
}

// Legacy flat-text wrapper, still used by the old Inngest function until the
// pipeline is rebuilt.
export async function extractNoteText(fileType: NoteFileType, buffer: Buffer): Promise<string> {
  return (await extractSegments(fileType, buffer)).map((s) => s.text).join("\n\n");
}
