import { describe, it, expect } from "vitest";
import { Quiz } from "./quiz.model";

describe("Quiz model", () => {
  it("accepts aiModel and defaults truncated to false", () => {
    const quiz = new Quiz({
      userId: "user_123",
      noteId: "507f1f77bcf86cd799439011",
      aiModel: "llama-3.3-70b-versatile",
    });
    const err = quiz.validateSync();
    expect(err).toBeUndefined();
    expect(quiz.truncated).toBe(false);
  });
});
