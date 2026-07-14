const MAX_SOURCE_CHARS = 40000; // cap how much of a note we index
const MAX_CHUNKS = 80;

export function chunkText(
  text: string,
  { size = 900, overlap = 150 }: { size?: number; overlap?: number } = {}
): string[] {
  const clean = String(text)
    .replace(/\r/g, "")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, MAX_SOURCE_CHARS);
  if (!clean) return [];

  const chunks: string[] = [];
  let start = 0;
  while (start < clean.length) {
    let end = Math.min(start + size, clean.length);
    if (end < clean.length) {
      const slice = clean.slice(start, end);
      const brk = Math.max(
        slice.lastIndexOf(". "),
        slice.lastIndexOf("\n"),
        slice.lastIndexOf("? "),
        slice.lastIndexOf("! ")
      );
      if (brk > size * 0.5) end = start + brk + 1;
    }
    const piece = clean.slice(start, end).trim();
    if (piece) chunks.push(piece);
    if (end >= clean.length) break;
    start = Math.max(end - overlap, start + 1);
  }
  return chunks.slice(0, MAX_CHUNKS);
}
