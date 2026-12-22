import { describe, it, expect } from "vitest";
import { chatRequestSchema } from "./chat.schema";

const msg = (text: string, role = "user") => ({ id: "m1", role, parts: [{ type: "text", text }] });
const oid = "a".repeat(24);
const ok = { message: msg("hello"), model: "qwen-3.8-27b" };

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
  const withParts = (parts: unknown[]) => ({ ...ok, message: { id: "m", role: "user", parts } });
  it("rejects a file part with a huge url", () => {
    const parts = [{ type: "text", text: "hi" }, { type: "file", mediaType: "image/png", url: "data:image/png;base64," + "A".repeat(5_000_000) }];
    expect(chatRequestSchema.safeParse(withParts(parts)).success).toBe(false);
  });
  it("rejects a text part with extra keys", () => {
    expect(chatRequestSchema.safeParse(withParts([{ type: "text", text: "hi", providerMetadata: {} }])).success).toBe(false);
  });
  it("rejects 11 text parts", () => {
    expect(chatRequestSchema.safeParse(withParts(Array(11).fill({ type: "text", text: "a" }))).success).toBe(false);
  });
  it("rejects step-start and tool parts", () => {
    expect(chatRequestSchema.safeParse(withParts([{ type: "text", text: "a" }, { type: "step-start" }])).success).toBe(false);
    expect(chatRequestSchema.safeParse(withParts([{ type: "text", text: "a" }, { type: "tool-x", toolCallId: "1" }])).success).toBe(false);
  });
});

describe("chatRequestSchema model aliases", () => {
  it("aliases retired ids to the default model", () => {
    for (const model of ["llama-3.1-8b-instant", "llama-3.3-70b-versatile"]) {
      const r = chatRequestSchema.safeParse({ ...ok, model });
      expect(r.success && r.data.model).toBe("qwen-3.8-27b");
    }
  });
  it("accepts the new ids unchanged", () => {
    const r = chatRequestSchema.safeParse({ ...ok, model: "gpt-oss-120b" });
    expect(r.success && r.data.model).toBe("gpt-oss-120b");
  });
  it("rejects prototype-key ids", () => {
    expect(chatRequestSchema.safeParse({ ...ok, model: "constructor" }).success).toBe(false);
  });
  it("accepts an optional timeZone string up to 64 chars (validated against Intl by the route)", () => {
    expect(chatRequestSchema.safeParse({ ...ok, timeZone: "Asia/Karachi" }).success).toBe(true);
    expect(chatRequestSchema.safeParse({ ...ok, timeZone: "x".repeat(64) }).success).toBe(true);
    expect(chatRequestSchema.safeParse({ ...ok, timeZone: "x".repeat(65) }).success).toBe(false);
    expect(chatRequestSchema.safeParse({ ...ok, timeZone: 5 }).success).toBe(false);
  });
  it("is strict: a client can't send usage or allowance numbers (or any unknown field)", () => {
    expect(chatRequestSchema.safeParse({ ...ok, used: 0 }).success).toBe(false);
    expect(chatRequestSchema.safeParse({ ...ok, allowance: 1_000_000 }).success).toBe(false);
    expect(chatRequestSchema.safeParse({ ...ok, resetAt: "2026-12-15T00:00:00Z" }).success).toBe(false);
    expect(chatRequestSchema.safeParse({ ...ok, userId: "user_other" }).success).toBe(false);
  });
});
