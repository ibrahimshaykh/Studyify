import { describe, it, expect } from "vitest";
import { Types } from "mongoose";
import { ChatMessage } from "./chat-message.model";

describe("ChatMessage model", () => {
  it("defaults truncated false and citations []", () => {
    const m = new ChatMessage({
      conversationId: new Types.ObjectId(),
      userId: "u",
      role: "assistant",
      parts: [{ type: "text", text: "hi" }],
    });
    expect(m.truncated).toBe(false);
    expect(m.citations).toHaveLength(0);
    expect(m.validateSync()).toBeUndefined();
  });
  // TXT notes, OCR'd images, DOCX text before the first heading and headingless web pages all have
  // loc { kind: "none", label: "" }; a reply citing them must still be saved (it was rejected as
  // "locLabel is required", so the streamed answer vanished on reload).
  it("accepts a citation whose locLabel is empty", () => {
    const m = new ChatMessage({
      conversationId: new Types.ObjectId(),
      userId: "u",
      role: "assistant",
      parts: [{ type: "text", text: "From your notes [S1]." }],
      citations: [{ id: "S1", noteId: "n1", sourceName: "Lecture notes", locLabel: "", snippet: "Mitosis is…", score: 0.85 }],
    });
    expect(m.validateSync()).toBeUndefined();
    expect(m.citations[0].locLabel).toBe("");
  });
  it("stores a citation's chunkId and page range, and leaves page unset when absent", () => {
    const m = new ChatMessage({
      conversationId: new Types.ObjectId(),
      userId: "u",
      role: "assistant",
      citations: [
        { id: "S1", noteId: "n1", sourceName: "a.pdf", locLabel: "pp. 3–4", snippet: "s", score: 0.9, chunkId: "c1", page: { start: 3, end: 4 } },
        { id: "S2", noteId: "n1", sourceName: "b.docx", locLabel: "Intro", snippet: "s", score: 0.9 },
      ],
    });
    expect(m.validateSync()).toBeUndefined();
    const [pdf, docx] = m.toObject().citations;
    expect(pdf).toMatchObject({ chunkId: "c1", page: { start: 3, end: 4 } });
    expect(docx.page).toBeUndefined();
  });
  it("defaults a missing citation locLabel to an empty string", () => {
    const m = new ChatMessage({
      conversationId: new Types.ObjectId(),
      userId: "u",
      role: "assistant",
      citations: [{ id: "S1", noteId: "n1", sourceName: "Lecture notes", snippet: "Mitosis is…", score: 0.85 }],
    });
    expect(m.validateSync()).toBeUndefined();
    expect(m.citations[0].locLabel).toBe("");
  });
  // Migrated legacy citations are stored with snippet "" (scripts/migrate-conversations.ts).
  it("accepts a citation whose snippet is empty", () => {
    const m = new ChatMessage({
      conversationId: new Types.ObjectId(),
      userId: "u",
      role: "assistant",
      citations: [{ id: "S1", noteId: "n1", sourceName: "Lecture notes", locLabel: "", snippet: "", score: 0 }],
    });
    expect(m.validateSync()).toBeUndefined();
    expect(m.citations[0].snippet).toBe("");
  });
  it("indexes conversationId+createdAt", () => {
    expect(
      ChatMessage.schema.indexes().some(([f]: [Record<string, unknown>]) => JSON.stringify(f) === JSON.stringify({ conversationId: 1, createdAt: 1 }))
    ).toBe(true);
  });
  it("indexes userId", () => {
    expect(
      ChatMessage.schema.indexes().some(([f]: [Record<string, unknown>]) => JSON.stringify(f) === JSON.stringify({ userId: 1 }))
    ).toBe(true);
  });
  it("indexes createdAt+userId (active-student count for the daily allowance)", () => {
    expect(
      ChatMessage.schema.indexes().some(([f]: [Record<string, unknown>]) => JSON.stringify(f) === JSON.stringify({ createdAt: 1, userId: 1 }))
    ).toBe(true);
  });
});
