// src/models/conversation.model.test.ts
import { describe, it, expect } from "vitest";
import { Conversation } from "./conversation.model";

describe("Conversation model", () => {
  it("defaults model to llama-3.1-8b-instant", () => {
    const convo = new Conversation({ userId: "user_123" });
    expect(convo.lastModel).toBe("llama-3.1-8b-instant");
  });

  it("accepts an explicit model id", () => {
    const convo = new Conversation({ userId: "user_123", lastModel: "llama-3.3-70b-versatile" });
    expect(convo.lastModel).toBe("llama-3.3-70b-versatile");
  });
});
