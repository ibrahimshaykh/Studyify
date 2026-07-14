import type { NoteFileType } from "@/lib/validators/note.schema";
import { extractTxtText } from "./txt";
import { extractPdfText } from "./pdf";
import { extractPptxText, extractDocxText } from "./office";
import { ocrImageBuffer } from "./ocr";

export async function extractNoteText(
  fileType: NoteFileType,
  buffer: Buffer
): Promise<string> {
  switch (fileType) {
    case "txt":
      return extractTxtText(buffer);
    case "pdf":
      return extractPdfText(buffer);
    case "pptx":
      return extractPptxText(buffer);
    case "docx":
      return extractDocxText(buffer);
    case "image":
      return ocrImageBuffer(buffer);
  }
}
