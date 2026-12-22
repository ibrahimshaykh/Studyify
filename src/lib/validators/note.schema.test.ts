import { describe, it, expect } from "vitest";
import { validateNoteFile, noteIdParamSchema } from "./note.schema";

describe("validateNoteFile", () => {
  it("accepts a PDF under the size cap", () => {
    const result = validateNoteFile({
      name: "lecture.pdf",
      type: "application/pdf",
      size: 1024,
    });
    expect(result).toEqual({ valid: true, fileType: "pdf" });
  });

  it("accepts an image by mimetype", () => {
    const result = validateNoteFile({
      name: "whiteboard.png",
      type: "image/png",
      size: 2048,
    });
    expect(result).toEqual({ valid: true, fileType: "image" });
  });

  it("accepts office files reported as octet-stream by falling back to extension", () => {
    const result = validateNoteFile({
      name: "slides.pptx",
      type: "application/octet-stream",
      size: 4096,
    });
    expect(result).toEqual({ valid: true, fileType: "pptx" });
  });

  it("rejects a file over the 50MB cap", () => {
    const result = validateNoteFile({
      name: "huge.pdf",
      type: "application/pdf",
      size: 51 * 1024 * 1024,
    });
    expect(result.valid).toBe(false);
    if (!result.valid) expect(result.error).toMatch(/50 ?MB/i);
  });

  it("rejects an unsupported file type", () => {
    const result = validateNoteFile({
      name: "archive.zip",
      type: "application/zip",
      size: 1024,
    });
    expect(result.valid).toBe(false);
  });
});

describe("noteIdParamSchema", () => {
  it("accepts a valid ObjectId string", () => {
    const result = noteIdParamSchema.safeParse("507f1f77bcf86cd799439011");
    expect(result.success).toBe(true);
  });

  it("rejects a malformed id", () => {
    const result = noteIdParamSchema.safeParse("not-an-id");
    expect(result.success).toBe(false);
  });
});

import {
  createNoteFromBlobSchema,
  addUrlNoteSchema,
} from "./note.schema";

describe("csv + new schemas", () => {
  it("accepts csv by extension and MIME", () => {
    expect(validateNoteFile({ name: "a.csv", type: "", size: 1 })).toEqual({ valid: true, fileType: "csv" });
    expect(validateNoteFile({ name: "a", type: "text/csv", size: 1 })).toEqual({ valid: true, fileType: "csv" });
  });
  it("rejects .exe", () => {
    expect(validateNoteFile({ name: "a.exe", type: "application/x-msdownload", size: 1 }).valid).toBe(false);
  });
  it("createNoteFromBlobSchema validates", () => {
    const ok = { blobUrl: "https://x.test/a", pathname: "a", name: "a.pdf", size: 5, contentType: "application/pdf" };
    expect(createNoteFromBlobSchema.safeParse(ok).success).toBe(true);
    expect(createNoteFromBlobSchema.safeParse({ ...ok, blobUrl: "nope" }).success).toBe(false);
    expect(createNoteFromBlobSchema.safeParse({ ...ok, size: 0 }).success).toBe(false);
  });
  it("createNoteFromBlobSchema treats blobUrl, size and contentType as optional", () => {
    expect(createNoteFromBlobSchema.safeParse({ pathname: "a", name: "a.pdf" }).success).toBe(true);
    expect(createNoteFromBlobSchema.safeParse({ name: "a.pdf" }).success).toBe(false);
  });
  it("addUrlNoteSchema trims and caps", () => {
    expect(addUrlNoteSchema.parse({ url: "  https://a.b " }).url).toBe("https://a.b");
    expect(addUrlNoteSchema.safeParse({ url: "x".repeat(2049) }).success).toBe(false);
  });
});

// Production, 2026-12-20: an empty file was uploaded, then refused by POST /api/notes with a generic
// "Invalid upload details." (and its blob left behind). It is refused before upload now.
describe("validateNoteFile: empty files", () => {
  it("refuses a zero-byte file with a clear message", () => {
    expect(validateNoteFile({ name: "notes.txt", type: "text/plain", size: 0 })).toEqual({
      valid: false,
      error: "This file is empty.",
    });
  });
});
