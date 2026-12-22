import { describe, it, expect } from "vitest";
import { Note } from "./note.model";

describe("Note model", () => {
  it("requires userId, title, and storageKey", () => {
    const note = new Note({});
    const err = note.validateSync();
    expect(err?.errors.userId).toBeDefined();
    expect(err?.errors.title).toBeDefined();
    expect(err?.errors.storageKey).toBeDefined();
  });

  it("indexes userId", () => {
    const indexes = Note.schema.indexes();
    const hasUserIdIndex = indexes.some(([fields]) => "userId" in fields);
    expect(hasUserIdIndex).toBe(true);
  });

  it("defaults status to processing", () => {
    const note = new Note({
      userId: "user_123",
      title: "Lecture 1",
      storageKey: "blob://abc",
      fileType: "pdf",
      sizeBytes: 1024,
    });
    expect(note.status).toBe("processing");
  });

  it("accepts image as a fileType", () => {
    const note = new Note({
      userId: "user_123",
      title: "Whiteboard photo",
      storageKey: "blob://abc",
      fileType: "image",
      sizeBytes: 1024,
    });
    const err = note.validateSync();
    expect(err?.errors.fileType).toBeUndefined();
  });
});

describe("Note model (rag rebuild)", () => {
  const base = { userId: "u", title: "t", storageKey: "k", sizeBytes: 1 };
  it("has rag defaults", () => {
    const n = new Note({ ...base, fileType: "pdf" });
    expect(n.sourceType).toBe("file");
    expect(n.chunkCount).toBe(0);
    expect(n.ingestVersion).toBe(0);
    expect(n.truncated).toBe(false);
  });
  it("accepts csv/html and reindexing stage", () => {
    for (const fileType of ["csv", "html"]) {
      expect(new Note({ ...base, fileType, stage: "reindexing" }).validateSync()).toBeUndefined();
    }
  });
  it("accepts the waiting stage with a resumeAt date", () => {
    const n = new Note({ ...base, fileType: "pdf", stage: "waiting", resumeAt: "2026-12-13T08:00:00.000Z" });
    expect(n.validateSync()).toBeUndefined();
    expect(n.resumeAt).toBeInstanceOf(Date);
  });
});
