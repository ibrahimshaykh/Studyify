// src/models/conversation.model.test.ts
import { describe, it, expect } from "vitest";
import { Conversation } from "./conversation.model";

describe("Conversation model", () => {
  it("defaults model to qwen-3.8-27b", () => {
    const convo = new Conversation({ userId: "user_123" });
    expect(convo.lastModel).toBe("qwen-3.8-27b");
  });

  it("accepts an explicit model id", () => {
    const convo = new Conversation({ userId: "user_123", lastModel: "gpt-oss-120b" });
    expect(convo.lastModel).toBe("gpt-oss-120b");
  });
});
