import { describe, it, expect } from "vitest";
import { chunkText } from "./chunk";

describe("chunkText", () => {
  it("returns an empty array for empty input", () => {
    expect(chunkText("")).toEqual([]);
    expect(chunkText("   ")).toEqual([]);
  });

  it("returns the whole text as one chunk when it's shorter than the chunk size", () => {
    const result = chunkText("A short note.", { size: 900, overlap: 150 });
    expect(result).toEqual(["A short note."]);
  });

  it("splits long text into multiple overlapping chunks", () => {
    const sentence = "This is a test sentence that repeats. ";
    const longText = sentence.repeat(50); // well over 900 chars
    const result = chunkText(longText, { size: 200, overlap: 40 });
    expect(result.length).toBeGreaterThan(1);
    // Every chunk should be non-empty and within a reasonable bound of the requested size.
    for (const chunk of result) {
      expect(chunk.length).toBeGreaterThan(0);
      expect(chunk.length).toBeLessThanOrEqual(250);
    }
  });

  it("caps the number of chunks at 80", () => {
    const sentence = "Word ";
    const hugeText = sentence.repeat(50000); // far more than 80 chunks worth
    const result = chunkText(hugeText, { size: 100, overlap: 10 });
    expect(result.length).toBeLessThanOrEqual(80);
  });
});
