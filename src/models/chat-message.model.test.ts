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
