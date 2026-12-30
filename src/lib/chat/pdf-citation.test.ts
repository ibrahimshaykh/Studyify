import { describe, it, expect } from "vitest";
import { pdfPageRange } from "./pdf-citation";

const base = { id: "S1", noteId: "n", sourceName: "a.pdf", snippet: "x", score: 1 };

describe("pdfPageRange", () => {
  it("uses page when present", () => {
    expect(pdfPageRange({ ...base, locLabel: "p. 9", page: { start: 3, end: 4 } })).toEqual({ start: 3, end: 4 });
  });

  it("parses p. N from old labels", () => {
    expect(pdfPageRange({ ...base, locLabel: "p. 7" })).toEqual({ start: 7, end: 7 });
  });

  it("parses pp. A–B (en dash) from old labels", () => {
    expect(pdfPageRange({ ...base, locLabel: "pp. 3–4" })).toEqual({ start: 3, end: 4 });
  });

  it("is null for slides, sections and empty labels", () => {
    for (const locLabel of ["Slide 2", "Slides 2–3", "Intro", "", "p. 0"]) {
      expect(pdfPageRange({ ...base, locLabel })).toBeNull();
    }
  });

  it("is null for URL sources even with a page label", () => {
    expect(pdfPageRange({ ...base, locLabel: "p. 2", sourceUrl: "https://x.com" })).toBeNull();
  });
});
