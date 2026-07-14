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
