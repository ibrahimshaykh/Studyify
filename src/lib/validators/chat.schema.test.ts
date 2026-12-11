import { describe, it, expect } from "vitest";
import { chatRequestSchema } from "./chat.schema";

const msg = (text: string, role = "user") => ({ id: "m1", role, parts: [{ type: "text", text }] });
const oid = "a".repeat(24);
const ok = { message: msg("hello"), model: "llama-3.1-8b-instant" };

describe("chatRequestSchema", () => {
  it("accepts a valid body", () => {
    expect(chatRequestSchema.safeParse({ ...ok, noteIds: [oid], conversationId: oid }).success).toBe(true);
  });
  it("rejects >4000 chars", () => {
    expect(chatRequestSchema.safeParse({ ...ok, message: msg("x".repeat(4001)) }).success).toBe(false);
  });
  it("accepts exactly 4000", () => {
    expect(chatRequestSchema.safeParse({ ...ok, message: msg("x".repeat(4000)) }).success).toBe(true);
  });
  it("rejects 21 noteIds", () => {
    expect(chatRequestSchema.safeParse({ ...ok, noteIds: Array(21).fill(oid) }).success).toBe(false);
  });
  it("rejects non-ObjectId noteId", () => {
    expect(chatRequestSchema.safeParse({ ...ok, noteIds: ["nope"] }).success).toBe(false);
  });
  it("rejects unknown model", () => {
    expect(chatRequestSchema.safeParse({ ...ok, model: "gpt-9" }).success).toBe(false);
  });
  it("rejects assistant role", () => {
    expect(chatRequestSchema.safeParse({ ...ok, message: msg("hi", "assistant") }).success).toBe(false);
  });
  it("rejects message without text part", () => {
    expect(chatRequestSchema.safeParse({ ...ok, message: { id: "m", role: "user", parts: [] } }).success).toBe(false);
  });
});
