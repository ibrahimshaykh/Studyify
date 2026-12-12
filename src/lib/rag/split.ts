import type { ChunkDraft, Loc, Segment } from "./types";

export type SplitOptions = {
  chunkSize?: number;
  chunkOverlap?: number;
  minSegmentChars?: number;
  maxChunks?: number;
};

const SEPARATORS = ["\n\n", "\n", ". ", "? ", "! ", "; ", ", ", " ", ""];
const EN_DASH = "–";
const WS = /\s/;

function mergeLoc(a: Loc, b: Loc): Loc {
  if (a.kind === "page" && a.start !== undefined && b.end !== undefined) {
    return { kind: "page", start: a.start, end: b.end, label: `pp. ${a.start}${EN_DASH}${b.end}` };
  }
  if (a.kind === "slide" && a.start !== undefined && b.end !== undefined) {
    return { kind: "slide", start: a.start, end: b.end, label: `Slides ${a.start}${EN_DASH}${b.end}` };
  }
  // section / none: keep the first segment's label and kind
  return a;
}

/** Merge segments shorter than `min` with the next segment of the same kind. */
function mergeShort(segments: Segment[], min: number): Segment[] {
  const out: Segment[] = [];
  let i = 0;
  while (i < segments.length) {
    let cur = segments[i++];
    while (
      cur.loc.kind !== "rows" &&
      cur.text.length < min &&
      i < segments.length &&
      segments[i].loc.kind === cur.loc.kind
    ) {
      const next = segments[i++];
      cur = { text: `${cur.text}\n\n${next.text}`, loc: mergeLoc(cur.loc, next.loc) };
    }
    out.push(cur);
  }
  return out;
}

/** Split keeping the separator attached to the preceding piece. */
function splitKeep(text: string, sep: string, size: number): string[] {
  const parts: string[] = [];
  if (sep === "") {
    for (let pos = 0; pos < text.length; ) {
      let end = Math.min(pos + size, text.length);
      if (end < text.length) {
        const c = text.charCodeAt(end - 1);
        if (c >= 0xd800 && c <= 0xdbff && end - 1 > pos) end--; // don't split a surrogate pair
      }
      parts.push(text.slice(pos, end));
      pos = end;
    }
    return parts;
  }
  let pos = 0;
  for (let i = text.indexOf(sep, pos); i !== -1; i = text.indexOf(sep, pos)) {
    parts.push(text.slice(pos, i + sep.length));
    pos = i + sep.length;
  }
  if (pos < text.length) parts.push(text.slice(pos));
  return parts;
}

/** Break text into atomic pieces, each <= size, at the coarsest possible separators. */
function toPieces(text: string, size: number, level: number, out: string[]): void {
  if (text.length <= size) {
    out.push(text);
    return;
  }
  for (const part of splitKeep(text, SEPARATORS[level], size)) {
    if (part.length <= size) out.push(part);
    else toPieces(part, size, level + 1, out);
  }
}

/** Tail of `prev` (<= budget chars) that begins at a word boundary. */
function overlapTail(prev: string, budget: number): string {
  if (budget <= 0 || prev.length === 0) return "";
  let i = prev.length - budget;
  if (i <= 0) return prev;
  while (i < prev.length && !WS.test(prev[i - 1])) i++;
  while (i < prev.length && WS.test(prev[i])) i++;
  return i >= prev.length ? "" : prev.slice(i);
}

/** Split one text; calls emit per chunk, stops early if emit returns false. */
function splitText(
  text: string,
  size: number,
  overlap: number,
  emit: (chunk: string) => boolean,
): boolean {
  const pieces: string[] = [];
  toPieces(text, size, 0, pieces);

  let head = "";
  let parts: string[] = [];
  let len = 0;
  let prevRaw = "";

  const flush = (): boolean => {
    if (parts.length === 0) return true;
    const raw = head + parts.join("");
    prevRaw = raw;
    head = "";
    parts = [];
    len = 0;
    const chunk = raw.trim();
    return chunk === "" ? true : emit(chunk);
  };

  for (const p of pieces) {
    if (parts.length > 0 && len + p.length > size) {
      if (!flush()) return false;
    }
    if (parts.length === 0) {
      head = overlapTail(prevRaw, Math.min(overlap, size - p.length));
      len = head.length;
    }
    parts.push(p);
    len += p.length;
  }
  return flush();
}

export function splitSegments(
  segments: Segment[],
  opts: SplitOptions = {},
): { chunks: ChunkDraft[]; truncated: boolean } {
  const size = opts.chunkSize ?? 1000;
  const overlap = Math.max(0, Math.min(opts.chunkOverlap ?? 180, size - 1));
  const min = opts.minSegmentChars ?? 200;
  const max = opts.maxChunks ?? 2000;

  const chunks: ChunkDraft[] = [];
  let truncated = false;

  for (const seg of mergeShort(segments, min)) {
    const loc = seg.loc;
    const emit = (text: string): boolean => {
      if (chunks.length >= max) {
        truncated = true;
        return false;
      }
      chunks.push({ text, loc: { ...loc }, chunkIndex: chunks.length });
      return true;
    };
    if (loc.kind === "rows" && seg.text.length <= size) {
      const trimmed = seg.text.trim();
      if (trimmed !== "" && !emit(trimmed)) break;
      continue;
    }
    if (!splitText(seg.text, size, overlap, emit)) break;
  }
  return { chunks, truncated };
}
