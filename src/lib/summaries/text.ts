const MAX_SEGMENTS = 6;

// pdf-parse (and slide/doc extraction) leave messy whitespace and hyphenated line
// breaks. Clean it up so the model reads coherent prose.
export function cleanText(raw: string): string {
  return String(raw)
    .replace(/\r/g, "")
    .replace(/-\n(\p{L})/gu, "$1") // join hyphenated line breaks: "exam-\nple" → "example"
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// Split long text into a few segments, preferring paragraph/sentence boundaries.
export function splitSegments(text: string, size: number): string[] {
  const segments: string[] = [];
  let start = 0;
  while (start < text.length && segments.length < MAX_SEGMENTS) {
    let end = Math.min(start + size, text.length);
    if (end < text.length) {
      const slice = text.slice(start, end);
      const brk = Math.max(slice.lastIndexOf("\n\n"), slice.lastIndexOf(". "));
      if (brk > size * 0.5) end = start + brk + 1;
    }
    const seg = text.slice(start, end).trim();
    if (seg) segments.push(seg);
    start = end;
  }
  return segments;
}
