import { GENERATION_MODEL_ID } from "@/lib/ai/model-ids";
import { describe, it, expect, vi, beforeEach } from "vitest";

const chatCompleteMock = vi.fn();
vi.mock("@/lib/ai-providers", () => ({ chatComplete: (...args: unknown[]) => chatCompleteMock(...args) }));

describe("generateQuestions", () => {
  beforeEach(() => vi.clearAllMocks());

  it("generates the requested number of MCQs in one batch when target fits within batch size", async () => {
    chatCompleteMock.mockResolvedValue(
      JSON.stringify({
        questions: Array.from({ length: 5 }, (_, i) => ({
          question: `Question ${i}?`,
          options: ["A", "B", "C", "D"],
          correctIndex: 0,
          explanation: "Because.",
        })),
      })
    );

    const { generateQuestions } = await import("./generate");
    const result = await generateQuestions({ kind: "mcq", text: "source material", target: 5, model: GENERATION_MODEL_ID });

    expect(result).toHaveLength(5);
    expect(chatCompleteMock).toHaveBeenCalledTimes(1);
    const options = chatCompleteMock.mock.calls[0][2];
    expect(options.responseFormat).toEqual({ type: "json_object" });
  });

  it("passes the token meter to every chatComplete call (the student's allowance pays for it)", async () => {
    chatCompleteMock.mockResolvedValue(JSON.stringify({ questions: [] }));
    const { generateQuestions } = await import("./generate");
    const meter = { reserve: vi.fn() };
    await generateQuestions({ kind: "saq", text: "source", target: 3, model: GENERATION_MODEL_ID, meter });
    expect(chatCompleteMock.mock.calls[0][2].meter).toBe(meter);
  });

  it("makes multiple batched calls when target exceeds the batch size of 10", async () => {
    let call = 0;
    chatCompleteMock.mockImplementation(async () => {
      call++;
      const start = (call - 1) * 10;
      return JSON.stringify({
        questions: Array.from({ length: 10 }, (_, i) => ({
          question: `Question ${start + i}?`,
          options: ["A", "B", "C", "D"],
          correctIndex: 0,
        })),
      });
    });

    const { generateQuestions } = await import("./generate");
    const result = await generateQuestions({ kind: "mcq", text: "source material", target: 15, model: GENERATION_MODEL_ID });

    expect(result).toHaveLength(15);
    expect(chatCompleteMock).toHaveBeenCalledTimes(2);
  });

  it("deduplicates against already-existing questions", async () => {
    chatCompleteMock.mockResolvedValue(
      JSON.stringify({
        questions: [
          { question: "What is 2+2?", options: ["3", "4"], correctIndex: 1 },
          { question: "New question?", options: ["3", "4"], correctIndex: 1 },
        ],
      })
    );

    const { generateQuestions } = await import("./generate");
    const result = await generateQuestions({
      kind: "mcq",
      text: "source material",
      target: 2,
      existing: ["What is 2+2?"],
      model: GENERATION_MODEL_ID,
    });

    expect(result).toHaveLength(1);
    expect(result[0].question).toBe("New question?");
  });

  it("stops early if a batch produces no new questions (avoids spinning forever)", async () => {
    chatCompleteMock.mockResolvedValue(JSON.stringify({ questions: [] }));

    const { generateQuestions } = await import("./generate");
    const result = await generateQuestions({ kind: "mcq", text: "source material", target: 20, model: GENERATION_MODEL_ID });

    expect(result).toHaveLength(0);
    // Should not have looped indefinitely — bounded by maxAttempts, not target.
    expect(chatCompleteMock.mock.calls.length).toBeLessThan(10);
  });

  it("keeps partial results if a later batch's AI call fails", async () => {
    chatCompleteMock
      .mockResolvedValueOnce(
        JSON.stringify({ questions: Array.from({ length: 10 }, (_, i) => ({ question: `Q${i}?`, options: ["A", "B"], correctIndex: 0 })) })
      )
      .mockRejectedValueOnce(new Error("rate limited"));

    const { generateQuestions } = await import("./generate");
    const result = await generateQuestions({ kind: "mcq", text: "source material", target: 20, model: GENERATION_MODEL_ID });

    expect(result).toHaveLength(10);
  });

  it("rethrows if the very first AI call fails (nothing generated yet)", async () => {
    chatCompleteMock.mockRejectedValue(new Error("AI unavailable"));
    const { generateQuestions } = await import("./generate");
    await expect(
      generateQuestions({ kind: "mcq", text: "source material", target: 10, model: GENERATION_MODEL_ID })
    ).rejects.toThrow("AI unavailable");
  });

  it("generates SAQs using sanitizeSaq instead of sanitizeMcq", async () => {
    chatCompleteMock.mockResolvedValue(
      JSON.stringify({ questions: [{ question: "Explain X.", answer: "X is..." }] })
    );

    const { generateQuestions } = await import("./generate");
    const result = await generateQuestions({ kind: "saq", text: "source material", target: 1, model: GENERATION_MODEL_ID });

    expect(result).toEqual([{ question: "Explain X.", answer: "X is..." }]);
  });
});
