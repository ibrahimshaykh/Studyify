import { describe, it, expect } from "vitest";
import { matchPassage, normalizeForMatch } from "./match-passage";

describe("normalizeForMatch", () => {
  it("normalizes ligatures, quotes, dashes, case and whitespace", () => {
    expect(normalizeForMatch("The ﬁrst “Quote” — Done")).toBe('thefirst"quote"-done');
  });

  it("drops soft hyphens", () => {
    expect(normalizeForMatch("infor­mation")).toBe("information");
  });
});

describe("matchPassage", () => {
  const photo = { pageNumber: 3, items: ["Photo", "synthesis converts ", "light energy."] };

  it("finds an exact passage split across items without spaces", () => {
    expect(matchPassage([photo], "photosynthesis converts light")).toEqual([
      { pageNumber: 3, itemIndex: 0, start: 0, end: 5 },
      { pageNumber: 3, itemIndex: 1, start: 0, end: 18 },
      { pageNumber: 3, itemIndex: 2, start: 0, end: 5 },
    ]);
  });

  it("matches across a page boundary", () => {
    const pages = [
      { pageNumber: 3, items: ["The cell cycle has ", "phases."] },
      { pageNumber: 4, items: ["Mitosis is ", "one of them."] },
    ];
    expect(matchPassage(pages, "has phases.\n\nMitosis is one")).toEqual([
      { pageNumber: 3, itemIndex: 0, start: 15, end: 18 },
      { pageNumber: 3, itemIndex: 1, start: 0, end: 7 },
      { pageNumber: 4, itemIndex: 0, start: 0, end: 10 },
      { pageNumber: 4, itemIndex: 1, start: 0, end: 3 },
    ]);
  });

  it("strips a trailing ellipsis from snippets", () => {
    expect(matchPassage([photo], "converts light…")).toEqual([
      { pageNumber: 3, itemIndex: 1, start: 10, end: 18 },
      { pageNumber: 3, itemIndex: 2, start: 0, end: 5 },
    ]);
  });

  it("falls back to the sentences it can find", () => {
    const page = { pageNumber: 1, items: ["Sentence one is here and long. ", "Something else entirely. ", "Sentence three is here and long."] };
    const passage = "Sentence one is here and long. Garbled OCR text that never appears anywhere. Sentence three is here and long.";
    expect(matchPassage([page], passage)).toEqual([
      { pageNumber: 1, itemIndex: 0, start: 0, end: 30 },
      { pageNumber: 1, itemIndex: 2, start: 0, end: 32 },
    ]);
  });

  it("ignores fallback sentences shorter than 20 normalized characters", () => {
    expect(matchPassage([{ pageNumber: 1, items: ["Yes. Maybe. No."] }], "Yes. No.")).toEqual([]);
  });

  it("returns [] when nothing matches", () => {
    expect(matchPassage([{ pageNumber: 1, items: ["abc"] }], "zzz zzz zzz zzz zzz zzz")).toEqual([]);
  });

  it("returns [] for an empty passage or no pages", () => {
    expect(matchPassage([photo], "  … ")).toEqual([]);
    expect(matchPassage([], "photosynthesis")).toEqual([]);
  });
});
