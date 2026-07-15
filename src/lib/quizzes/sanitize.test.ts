import { describe, it, expect } from "vitest";
import { normalize, resolveCorrectIndex, sanitizeMcq, sanitizeSaq } from "./sanitize";

describe("normalize", () => {
  it("lowercases and strips non-alphanumeric characters", () => {
    expect(normalize("What is 2+2?!")).toBe("what is 2 2");
  });
});

describe("resolveCorrectIndex", () => {
  const options = ["Paris", "London", "Berlin", "Madrid"];

  it("uses an explicit integer index field", () => {
    expect(resolveCorrectIndex({ correctIndex: 2 }, options)).toBe(2);
    expect(resolveCorrectIndex({ answerIndex: 1 }, options)).toBe(1);
    expect(resolveCorrectIndex({ correct_index: 3 }, options)).toBe(3);
  });

  it("resolves a numeric answer field", () => {
    expect(resolveCorrectIndex({ answer: 0 }, options)).toBe(0);
  });

  it("resolves a single-letter answer like 'B' or '(B)'", () => {
    expect(resolveCorrectIndex({ answer: "B" }, options)).toBe(1);
    expect(resolveCorrectIndex({ answer: "(C)" }, options)).toBe(2);
  });

  it("resolves a letter-prefixed answer like 'B) London'", () => {
    expect(resolveCorrectIndex({ answer: "B) London" }, options)).toBe(1);
  });

  it("resolves an exact text match against the options", () => {
    expect(resolveCorrectIndex({ correct: "Berlin" }, options)).toBe(2);
  });

  it("resolves a partial/fuzzy text match against the options", () => {
    expect(resolveCorrectIndex({ correctAnswer: "berlin, germany" }, options)).toBe(2);
  });

  it("returns null when nothing resolves", () => {
    expect(resolveCorrectIndex({}, options)).toBeNull();
    expect(resolveCorrectIndex({ answer: "Tokyo" }, options)).toBeNull();
  });
});

describe("sanitizeMcq", () => {
  it("returns a clean MCQ for valid input", () => {
    const result = sanitizeMcq({
      question: " What is the capital of France? ",
      options: ["Paris", "London", "Berlin", "Madrid"],
      correctIndex: 0,
      explanation: "Paris is the capital of France.",
    });
    expect(result).toEqual({
      question: "What is the capital of France?",
      options: ["Paris", "London", "Berlin", "Madrid"],
      correctIndex: 0,
      explanation: "Paris is the capital of France.",
    });
  });

  it("returns null when question is missing or not a string", () => {
    expect(sanitizeMcq({})).toBeNull();
    expect(sanitizeMcq({ question: 123 })).toBeNull();
  });

  it("returns null when fewer than 2 usable options remain", () => {
    expect(sanitizeMcq({ question: "Q?", options: ["Only one"], correctIndex: 0 })).toBeNull();
  });

  it("caps options at 6", () => {
    const result = sanitizeMcq({
      question: "Q?",
      options: ["A", "B", "C", "D", "E", "F", "G"],
      correctIndex: 0,
    });
    expect(result?.options).toHaveLength(6);
  });

  it("returns null when the correct answer can't be resolved", () => {
    expect(sanitizeMcq({ question: "Q?", options: ["A", "B"], answer: "Not an option" })).toBeNull();
  });

  it("defaults explanation to an empty string when missing", () => {
    const result = sanitizeMcq({ question: "Q?", options: ["A", "B"], correctIndex: 0 });
    expect(result?.explanation).toBe("");
  });
});

describe("sanitizeSaq", () => {
  it("returns a clean SAQ for valid input", () => {
    const result = sanitizeSaq({ question: " What is 2+2? ", answer: " 4 " });
    expect(result).toEqual({ question: "What is 2+2?", answer: "4" });
  });

  it("accepts modelAnswer as an alternate field name", () => {
    const result = sanitizeSaq({ question: "Q?", modelAnswer: "An answer." });
    expect(result).toEqual({ question: "Q?", answer: "An answer." });
  });

  it("returns null when question is missing", () => {
    expect(sanitizeSaq({ answer: "A" })).toBeNull();
  });

  it("returns null when there's no usable answer", () => {
    expect(sanitizeSaq({ question: "Q?" })).toBeNull();
    expect(sanitizeSaq({ question: "Q?", answer: "   " })).toBeNull();
  });
});
