import { describe, it, expect } from "vitest";
import { rerank, queryKeywords, textSimilarity, type Hit } from "./rerank";

function hit(id: string, text: string, score: number): Hit {
  return { chunkId: id, noteId: "n" + id, text, loc: { kind: "page", start: 1, end: 1, label: "p. 1" }, sourceName: "Notes", score };
}

describe("queryKeywords", () => {
  it("lowercases, keeps words of 3+ chars and drops stopwords and duplicates", () => {
    expect(queryKeywords("What is the Krebs cycle in a CELL, the cell?")).toEqual(["krebs", "cycle", "cell"]);
  });

  it("keeps an Urdu word containing a combining mark as one token", () => {
    const word = "\u06A9\u0651\u062A\u0627\u0628"; // kaf + shadda (U+0651, a combining mark) + "taab"
    expect(queryKeywords(word)).toEqual([word]);
    expect(queryKeywords(`${word} \u06A9\u0627`)).toEqual([word]);
  });

  it("returns [] for a query of only stopwords / short words", () => {
    expect(queryKeywords("what is it to be")).toEqual([]);
  });
});

describe("textSimilarity", () => {
  it("is 1 for identical text and 0 for disjoint text", () => {
    expect(textSimilarity("alpha beta gamma", "gamma beta alpha")).toBe(1);
    expect(textSimilarity("alpha beta gamma", "delta epsilon zeta")).toBe(0);
  });
});

describe("rerank", () => {
  it("keyword boost reorders near-ties", () => {
    const a = hit("a", "Cells divide by a process involving chromosomes and spindles.", 0.81);
    const b = hit("b", "Mitosis is the stage where the nucleus splits into two identical nuclei.", 0.8);
    const out = rerank([a, b], "explain mitosis nucleus", 2);
    expect(out.map((h) => h.chunkId)).toEqual(["b", "a"]);
  });

  it("does not let the keyword boost overturn a clear score gap", () => {
    const a = hit("a", "Cells divide by a process involving chromosomes and spindles.", 0.9);
    const b = hit("b", "Mitosis is the stage where the nucleus splits into two identical nuclei.", 0.8);
    expect(rerank([a, b], "explain mitosis nucleus", 2).map((h) => h.chunkId)).toEqual(["a", "b"]);
  });

  it("MMR drops a near-duplicate chunk in favour of a distinct one", () => {
    const text = "Photosynthesis converts light energy into chemical energy stored in glucose molecules inside chloroplasts.";
    const a = hit("a", text, 0.9);
    // Overlaps heavily with `a` but stays below the hard near-duplicate cutoff, so MMR decides.
    const dup = hit("dup", "Photosynthesis converts light energy into chemical energy stored as sugar molecules within plant chloroplasts.", 0.89);
    expect(textSimilarity(text, dup.text)).toBeGreaterThan(0.5);
    expect(textSimilarity(text, dup.text)).toBeLessThan(0.9);
    const c = hit("c", "Cellular respiration releases energy from glucose using oxygen in the mitochondria.", 0.8);
    const out = rerank([a, dup, c], "photosynthesis energy", 2);
    expect(out.map((h) => h.chunkId)).toEqual(["a", "c"]);
  });

  it("drops a near-duplicate even when k leaves room for it", () => {
    const text = "Photosynthesis converts light energy into chemical energy stored in glucose molecules inside chloroplasts.";
    const out = rerank([hit("a", text, 0.9), hit("dup", text, 0.89)], "photosynthesis", 6);
    expect(out.map((h) => h.chunkId)).toEqual(["a"]);
  });

  it("returns at most k hits, best first, and never mutates input", () => {
    const hits = Array.from({ length: 10 }, (_, i) =>
      hit(String(i), `topic${i} unique${i} words${i} about subject number ${i * 7}`, 0.9 - i * 0.01),
    );
    const before = JSON.stringify(hits);
    const out = rerank(hits, "subject", 3);
    expect(out).toHaveLength(3);
    expect(out[0].chunkId).toBe("0");
    expect(JSON.stringify(hits)).toBe(before);
    expect(out[0]).toBe(hits[0]);
  });

  it("handles empty input and k <= 0", () => {
    expect(rerank([], "anything", 6)).toEqual([]);
    expect(rerank([hit("a", "text here", 0.9)], "text", 0)).toEqual([]);
  });
});
