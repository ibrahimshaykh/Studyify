import { GENERATION_MODEL_ID } from "@/lib/ai/model-ids";
import { describe, it, expect, vi, beforeEach } from "vitest";

const chatCompleteMock = vi.fn();
vi.mock("@/lib/ai-providers", () => ({ chatComplete: (...args: unknown[]) => chatCompleteMock(...args) }));

describe("generateSummary", () => {
  beforeEach(() => vi.clearAllMocks());

  it("summarizes short text in a single pass using the reduce model", async () => {
    chatCompleteMock.mockResolvedValue("## Overview\nA short summary.");
    const { generateSummary } = await import("./generate");

    const result = await generateSummary("Some short note text.");
    expect(result).toBe("## Overview\nA short summary.");
    expect(chatCompleteMock).toHaveBeenCalledTimes(1);
    expect(chatCompleteMock.mock.calls[0][0]).toBe(GENERATION_MODEL_ID);
  });

  it("passes the token meter to every chatComplete call, map and reduce", async () => {
    chatCompleteMock.mockResolvedValue("notes");
    const { generateSummary } = await import("./generate");
    const meter = { reserve: vi.fn() };
    await generateSummary("Short.", { meter });
    await generateSummary("Sentence. ".repeat(2000), { meter });
    expect(chatCompleteMock).toHaveBeenCalledTimes(4);
    for (const call of chatCompleteMock.mock.calls) expect(call[2].meter).toBe(meter);
  });

  it("every call has an explicit output cap: single pass, map and combine", async () => {
    chatCompleteMock.mockResolvedValue("notes");
    const { generateSummary } = await import("./generate");
    await generateSummary("Short.");
    await generateSummary("Sentence. ".repeat(2000));
    expect(chatCompleteMock).toHaveBeenCalledTimes(4);
    const caps = chatCompleteMock.mock.calls.map((c) => c[2].maxTokens);
    for (const cap of caps) expect(Number.isInteger(cap) && cap > 0).toBe(true);
    // single pass and combine write the full summary; the map parts are shorter.
    expect(caps[0]).toBe(caps[3]);
    expect(caps[1]).toBeLessThan(caps[0]);
  });

  it("map-reduces long text: summarizes each segment with the fast model, then combines with the reduce model", async () => {
    chatCompleteMock
      .mockResolvedValueOnce("Part 1 notes")
      .mockResolvedValueOnce("Part 2 notes")
      .mockResolvedValueOnce("## Overview\nCombined summary.");

    const { generateSummary } = await import("./generate");
    const longText = "Sentence. ".repeat(2000); // ~20,000 chars — over the 18000-char single-pass threshold, but small enough to reliably split into exactly 2 segments at SEG_SIZE=14000

    const result = await generateSummary(longText);
    expect(result).toBe("## Overview\nCombined summary.");
    expect(chatCompleteMock).toHaveBeenCalledTimes(3);
    // First two calls use the fast map model, last call uses the reduce model.
    expect(chatCompleteMock.mock.calls[0][0]).toBe(GENERATION_MODEL_ID);
    expect(chatCompleteMock.mock.calls[1][0]).toBe(GENERATION_MODEL_ID);
    expect(chatCompleteMock.mock.calls[2][0]).toBe(GENERATION_MODEL_ID);
  });

  it("keeps partial results if a later segment fails, and still produces a combined summary", async () => {
    chatCompleteMock
      .mockResolvedValueOnce("Part 1 notes")
      .mockRejectedValueOnce(new Error("rate limited"))
      .mockResolvedValueOnce("## Overview\nSummary from partial notes.");

    const { generateSummary } = await import("./generate");
    const longText = "Sentence. ".repeat(3000);

    const result = await generateSummary(longText);
    expect(result).toBe("## Overview\nSummary from partial notes.");
  });

  it("rethrows if the very first segment fails (no partial results to fall back on)", async () => {
    chatCompleteMock.mockRejectedValue(new Error("AI unavailable"));
    const { generateSummary } = await import("./generate");
    const longText = "Sentence. ".repeat(3000);

    await expect(generateSummary(longText)).rejects.toThrow("AI unavailable");
  });
});
