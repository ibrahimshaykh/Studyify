import { z } from "zod";
import { MAX_FILE_SIZE } from "@/lib/constants";

export type NoteFileType = "pdf" | "pptx" | "docx" | "txt" | "image" | "csv" | "html";

const MIME_TO_TYPE: Record<string, NoteFileType> = {
  "application/pdf": "pdf",
  "text/plain": "txt",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "image/jpeg": "image",
  "image/png": "image",
  "image/webp": "image",
  "text/csv": "csv",
};

const EXT_TO_TYPE: Record<string, NoteFileType> = {
  ".pdf": "pdf",
  ".txt": "txt",
  ".pptx": "pptx",
  ".docx": "docx",
  ".jpg": "image",
  ".jpeg": "image",
  ".png": "image",
  ".webp": "image",
  ".csv": "csv",
};

function extOf(filename: string): string {
  const i = filename.lastIndexOf(".");
  return i === -1 ? "" : filename.slice(i).toLowerCase();
}

export type ValidateNoteFileResult =
  | { valid: true; fileType: NoteFileType }
  | { valid: false; error: string };

export function validateNoteFile(file: {
  name: string;
  type: string;
  size: number;
}): ValidateNoteFileResult {
  if (file.size > MAX_FILE_SIZE) {
    return { valid: false, error: "Files must be 50MB or smaller." };
  }
  // An empty file has nothing to index; refused before upload (the server then rejected it with a
  // generic "Invalid upload details." and the uploaded blob was left behind).
  if (file.size === 0) {
    return { valid: false, error: "This file is empty." };
  }

  const byMime = MIME_TO_TYPE[file.type];
  const byExt = EXT_TO_TYPE[extOf(file.name)];
  const fileType = byMime ?? byExt;

  if (!fileType) {
    return {
      valid: false,
      error: "Only PDF, PowerPoint, Word, image, text, and CSV files are allowed.",
    };
  }

  return { valid: true, fileType };
}

export const noteIdParamSchema = z
  .string()
  .regex(/^[0-9a-fA-F]{24}$/, "Invalid note id");

// blobUrl, size and contentType are ignored server-side (the real values come from
// head()); clients may still send them, so they stay optional and validated if present.
export const createNoteFromBlobSchema = z.object({
  blobUrl: z.url().optional(),
  pathname: z.string().max(512),
  name: z.string().min(1).max(255),
  size: z.number().int().positive().max(MAX_FILE_SIZE).optional(),
  contentType: z.string().max(128).optional(),
});

export const addUrlNoteSchema = z.object({ url: z.string().trim().max(2048) });
