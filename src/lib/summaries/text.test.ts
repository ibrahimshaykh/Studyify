import { describe, it, expect } from "vitest";
import { cleanText, splitSegments } from "./text";

describe("cleanText", () => {
  it("joins hyphenated line breaks", () => {
    expect(cleanText("This is an exam-\nple sentence.")).toBe("This is an example sentence.");
  });

  it("collapses runs of whitespace and blank lines", () => {
    expect(cleanText("Line one.\n\n\n\nLine two.   with   spaces")).toBe(
      "Line one.\n\nLine two. with spaces"
    );
  });

  it("trims leading/trailing whitespace", () => {
    expect(cleanText("  \n hello \n  ")).toBe("hello");
  });
});

describe("splitSegments", () => {
  it("returns the whole text as one segment when shorter than size", () => {
    expect(splitSegments("short text", 1000)).toEqual(["short text"]);
  });

  it("splits long text into multiple segments preferring paragraph/sentence breaks", () => {
    const para = "This is a sentence. ".repeat(100); // ~2000 chars
    const result = splitSegments(para, 500);
    expect(result.length).toBeGreaterThan(1);
    for (const seg of result) expect(seg.length).toBeGreaterThan(0);
  });

  it("caps the number of segments at MAX_SEGMENTS (6)", () => {
    const huge = "word ".repeat(100000);
    const result = splitSegments(huge, 100);
    expect(result.length).toBeLessThanOrEqual(6);
  });
});
