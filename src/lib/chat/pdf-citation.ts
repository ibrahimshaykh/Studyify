import type { Citation, PageRange } from "@/lib/rag/types";

/** What `GET /api/notes/[id]/passage` returns: the PDF to show and, for a live chunk, its full text. */
export type PassageResponse = { fileUrl: string; title: string; text: string | null; page: PageRange | null };

/** "p. 7" or "pp. 3–4" (en dash), exactly as the PDF extractor and chunk merger write them. */
const PAGE_LABEL = /^pp?\. (\d+)(?:–(\d+))?$/;

/**
 * The PDF pages a citation points at, or null when the source isn't a PDF. Citations saved before
 * `page` existed fall back to parsing their "p. N" / "pp. A–B" label.
 */
export function pdfPageRange(c: Citation): PageRange | null {
  if (c.sourceUrl) return null;
  if (c.page) return c.page;
  const m = PAGE_LABEL.exec(c.locLabel);
  if (!m) return null;
  const start = Number(m[1]);
  const end = m[2] ? Number(m[2]) : start;
  return start >= 1 && end >= start ? { start, end } : null;
}
