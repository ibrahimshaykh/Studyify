/** One rendered PDF page's text-layer items, in reading order. */
export type PageText = { pageNumber: number; items: string[] };

/** Characters [start, end) of one text-layer item that belong to the matched passage. */
export type ItemRange = { pageNumber: number; itemIndex: number; start: number; end: number };

/** Fallback sentences shorter than this (normalized) are too generic to highlight on their own. */
const MIN_SENTENCE = 20;

/**
 * The comparison form of PDF text: compatibility-normalized (ligatures → letters), lower-case,
 * curly quotes and dash variants unified, soft hyphens and all whitespace removed. Whitespace goes
 * entirely because pdf.js splits words across text items with or without spaces between them.
 */
export function normalizeForMatch(s: string): string {
  return s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[‘’‚′]/g, "'")
    .replace(/[“”„″]/g, '"')
    .replace(/[‐-―−]/g, "-")
    .replace(/­/g, "")
    .replace(/\s+/g, "");
}

type CharPos = { pageNumber: number; itemIndex: number; offset: number };

/** All pages' items as one normalized string, with each normalized char's origin. */
function buildHaystack(pages: PageText[]): { text: string; origin: CharPos[] } {
  let text = "";
  const origin: CharPos[] = [];
  for (const { pageNumber, items } of pages) {
    items.forEach((item, itemIndex) => {
      for (let offset = 0; offset < item.length; offset++) {
        const norm = normalizeForMatch(item[offset]);
        for (const ch of norm) {
          text += ch;
          origin.push({ pageNumber, itemIndex, offset });
        }
      }
    });
  }
  return { text, origin };
}

/** Haystack span [from, to) → item ranges, consecutive chars of one item merged. */
function toRanges(origin: CharPos[], from: number, to: number): ItemRange[] {
  const out: ItemRange[] = [];
  for (let i = from; i < to; i++) {
    const p = origin[i];
    const last = out[out.length - 1];
    if (last && last.pageNumber === p.pageNumber && last.itemIndex === p.itemIndex) {
      last.end = Math.max(last.end, p.offset + 1);
    } else {
      out.push({ pageNumber: p.pageNumber, itemIndex: p.itemIndex, start: p.offset, end: p.offset + 1 });
    }
  }
  return out;
}

/**
 * Where `passage` sits in the pages' text: the whole passage if it's there, otherwise every sentence
 * of it (≥ 20 normalized chars) that is. Empty when nothing matches (e.g. scanned PDFs, no text layer).
 */
export function matchPassage(pages: PageText[], passage: string): ItemRange[] {
  const trimmed = passage.trim().replace(/…$/, "");
  const needle = normalizeForMatch(trimmed);
  if (!needle) return [];
  const { text, origin } = buildHaystack(pages);

  const whole = text.indexOf(needle);
  if (whole !== -1) return toRanges(origin, whole, whole + needle.length);

  const ranges: ItemRange[] = [];
  for (const sentence of trimmed.split(/(?<=[.!?])\s+/)) {
    const n = normalizeForMatch(sentence);
    if (n.length < MIN_SENTENCE) continue;
    const at = text.indexOf(n);
    if (at !== -1) ranges.push(...toRanges(origin, at, at + n.length));
  }
  return ranges;
}
