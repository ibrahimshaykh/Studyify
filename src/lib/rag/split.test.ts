import { describe, expect, it } from "vitest";
import { splitSegments } from "./split";
import type { Segment } from "./types";

const VOCAB = ["alpha", "bravo", "charlie", "delta", "echo", "foxtrot", "golf", "hotel"];
function prose(n: number): string {
  const sentences: string[] = [];
  for (let i = 0; i < n; i++) {
    const w = (k: number) => VOCAB[(i * 3 + k) % VOCAB.length];
    sentences.push(`${w(0)} ${w(1)} ${w(2)} ${w(3)} ${w(4)} ${w(5)} ${w(6)} ${w(7)} n${i}.`);
  }
  return sentences.join(" ");
}
const none = (text: string): Segment => ({ text, loc: { kind: "none", label: "" } });
const page = (n: number, text: string): Segment => ({
  text,
  loc: { kind: "page", start: n, end: n, label: `p. ${n}` },
});
const slide = (n: number, text: string): Segment => ({
  text,
  loc: { kind: "slide", start: n, end: n, label: `Slide ${n}` },
});

function overlapLen(a: string, b: string): number {
  for (let k = Math.min(a.length, b.length); k > 0; k--) {
    if (a.endsWith(b.slice(0, k))) return k;
  }
  return 0;
}

describe("splitSegments", () => {
  it("returns nothing for empty input", () => {
    expect(splitSegments([])).toEqual({ chunks: [], truncated: false });
  });

  it("never exceeds chunkSize and overlaps consecutive chunks by 1..180 chars", () => {
    const { chunks, truncated } = splitSegments([none(prose(400))]);
    expect(truncated).toBe(false);
    expect(chunks.length).toBeGreaterThan(5);
    for (const c of chunks) expect(c.text.length).toBeLessThanOrEqual(1000);
    for (let i = 1; i < chunks.length; i++) {
      const o = overlapLen(chunks[i - 1].text, chunks[i].text);
      expect(o).toBeGreaterThan(0);
      expect(o).toBeLessThanOrEqual(180);
    }
  });

  it("never cuts mid-word when sentence/word boundaries exist", () => {
    const { chunks } = splitSegments([none(prose(300))]);
    for (const c of chunks) {
      for (const tok of c.text.split(/\s+/)) {
        expect(tok.replace(/\.$/, "")).toMatch(/^(alpha|bravo|charlie|delta|echo|foxtrot|golf|hotel|n\d+)$/);
      }
    }
  });

  it("prefers paragraph boundaries", () => {
    const para = prose(8); // about 450 chars
    const { chunks } = splitSegments([none([para, para, para].join("\n\n"))]);
    // two paragraphs fit (about 900), third starts a new chunk at a paragraph start
    expect(chunks[0].text).toBe(`${para}\n\n${para}`);
    expect(chunks[1].text.endsWith(para)).toBe(true);
  });

  it("does not span pages unless tiny pages merge", () => {
    const big = prose(30);
    const { chunks } = splitSegments([page(1, big), page(2, big)]);
    expect(chunks.every((c) => c.loc.label === "p. 1" || c.loc.label === "p. 2")).toBe(true);
    const merged = splitSegments([page(1, big), page(3, "tiny a"), page(4, "tiny b"), slide(5, big)]);
    const m = merged.chunks.find((c) => c.text.includes("tiny a"))!;
    expect(m.loc).toEqual({ kind: "page", start: 3, end: 4, label: "pp. 3–4" });
    expect(m.text).toBe("tiny a\n\ntiny b");
  });

  it("merges tiny slides and sections, never across kinds", () => {
    const s = splitSegments([slide(2, "one"), slide(3, "two")]);
    expect(s.chunks).toHaveLength(1);
    expect(s.chunks[0].loc.label).toBe("Slides 2–3");
    const sec = splitSegments([
      { text: "a", loc: { kind: "section", label: "Intro" } },
      { text: "b", loc: { kind: "section", label: "Next" } },
    ]);
    expect(sec.chunks).toHaveLength(1);
    expect(sec.chunks[0].loc).toEqual({ kind: "section", label: "Intro" });
    const cross = splitSegments([page(1, "x"), slide(2, "y")]);
    expect(cross.chunks.map((c) => c.loc.kind)).toEqual(["page", "slide"]);
  });

  it("repeats merging while the result is still short", () => {
    const { chunks } = splitSegments([page(1, "a"), page(2, "b"), page(3, "c")]);
    expect(chunks).toHaveLength(1);
    expect(chunks[0].loc.label).toBe("pp. 1–3");
  });

  it("passes rows segments through untouched", () => {
    const rows: Segment[] = [
      { text: "a,b", loc: { kind: "rows", start: 1, end: 1, label: "Row 1" } },
      { text: "c,d", loc: { kind: "rows", start: 2, end: 2, label: "Row 2" } },
    ];
    const { chunks } = splitSegments(rows);
    expect(chunks.map((c) => c.text)).toEqual(["a,b", "c,d"]);
    expect(chunks.map((c) => c.loc.label)).toEqual(["Row 1", "Row 2"]);
  });

  it("splits an oversized rows segment but keeps its loc", () => {
    const loc = { kind: "rows" as const, start: 1, end: 1, label: "Row 1" };
    const { chunks } = splitSegments([{ text: prose(60), loc }]);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every((c) => c.loc.label === "Row 1")).toBe(true);
  });

  it("numbers chunks contiguously from 0", () => {
    const { chunks } = splitSegments([page(1, prose(100)), page(2, prose(100))]);
    expect(chunks.map((c) => c.chunkIndex)).toEqual(chunks.map((_, i) => i));
  });

  it("caps at maxChunks and flags truncation only when more remain", () => {
    const rows = (n: number): Segment[] =>
      Array.from({ length: n }, (_, i) => ({
        text: `row ${i}`,
        loc: { kind: "rows", start: i, end: i, label: `Row ${i}` },
      }));
    const over = splitSegments(rows(2001));
    expect(over.chunks).toHaveLength(2000);
    expect(over.truncated).toBe(true);
    const exact = splitSegments(rows(2000));
    expect(exact.chunks).toHaveLength(2000);
    expect(exact.truncated).toBe(false);
  });

  it("hard-splits a single giant token within the size limit", () => {
    const { chunks } = splitSegments([none("x".repeat(2500))]);
    expect(chunks.length).toBeGreaterThanOrEqual(3);
    for (const c of chunks) expect(c.text.length).toBeLessThanOrEqual(1000);
  });

  it("splits 2 MB of text into bounded chunks", () => {
    const text = prose(Math.ceil((2 * 1024 * 1024) / 62));
    const { chunks, truncated } = splitSegments([none(text)], { maxChunks: 1_000_000 });
    expect(truncated).toBe(false);
    expect(chunks.length).toBeGreaterThan(2000);
    for (const c of chunks) expect(c.text.length).toBeLessThanOrEqual(1000);
  });

  it("trims short rows segments before emitting", () => {
    const { chunks } = splitSegments([
      { text: "  a,b\n1,2\n  ", loc: { kind: "rows", start: 1, end: 2, label: "Rows 1\u20132" } },
    ]);
    expect(chunks.map((c) => c.text)).toEqual(["a,b\n1,2"]);
  });
});
