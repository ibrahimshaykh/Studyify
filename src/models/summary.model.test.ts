import { describe, it, expect } from "vitest";
import { Summary } from "./summary.model";

describe("Summary model", () => {
  it("requires userId, noteId, and content", () => {
    const summary = new Summary({});
    const err = summary.validateSync();
    expect(err?.errors.userId).toBeDefined();
    expect(err?.errors.noteId).toBeDefined();
    expect(err?.errors.content).toBeDefined();
  });

  it("accepts aiModel and defaults truncated to false", () => {
    const summary = new Summary({
      userId: "user_123",
      noteId: "507f1f77bcf86cd799439011",
      content: "## Overview\n...",
      aiModel: "llama-3.3-70b-versatile",
    });
    const err = summary.validateSync();
    expect(err).toBeUndefined();
    expect(summary.truncated).toBe(false);
  });
});
