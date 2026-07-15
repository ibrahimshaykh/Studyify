export type Mcq = { question: string; options: string[]; correctIndex: number; explanation: string };
export type Saq = { question: string; answer: string };

export function normalize(q: string): string {
  return String(q).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

type RawItem = Record<string, unknown>;

export function resolveCorrectIndex(item: RawItem, options: string[]): number | null {
  const idxFields = [item.correctIndex, item.answerIndex, item.correct_index];
  for (const f of idxFields) if (Number.isInteger(f)) return f as number;

  const ans = item.answer ?? item.correct ?? item.correctAnswer ?? item.correct_option ?? item.correctOption;
  if (typeof ans === "number" && Number.isInteger(ans)) return ans;
  if (typeof ans === "string") {
    const a = ans.trim();
    if (/^\(?([A-Fa-f])\)?$/.test(a)) return a.replace(/[()]/g, "").toUpperCase().charCodeAt(0) - 65;
    const m = a.match(/^\(?([A-Fa-f])[).:\s]/);
    if (m) return m[1].toUpperCase().charCodeAt(0) - 65;

    const na = normalize(a);
    if (na) {
      const exact = options.findIndex((o) => normalize(o) === na);
      if (exact !== -1) return exact;
      const partial = options.findIndex((o) => {
        const no = normalize(o);
        // Require a minimum length before treating substring containment as a
        // fuzzy match — short normalized strings (e.g. a single-letter option
        // like "A") are trivially substrings of unrelated text (e.g. "an"
        // inside "Not an option"), producing false positives.
        if (no.length < 3 || na.length < 3) return false;
        return no.includes(na) || na.includes(no);
      });
      if (partial !== -1) return partial;
    }
  }
  return null;
}

export function sanitizeMcq(item: unknown): Mcq | null {
  if (!item || typeof item !== "object") return null;
  const it = item as RawItem;
  if (typeof it.question !== "string") return null;

  let options = Array.isArray(it.options)
    ? (it.options as unknown[]).map((o) => String(o).trim()).filter(Boolean)
    : [];
  if (options.length < 2) return null;
  options = options.slice(0, 6);

  const idx = resolveCorrectIndex(it, options);
  if (idx == null || idx < 0 || idx >= options.length) return null;

  return {
    question: it.question.trim(),
    options,
    correctIndex: idx,
    explanation: typeof it.explanation === "string" ? it.explanation.trim() : "",
  };
}

export function sanitizeSaq(item: unknown): Saq | null {
  if (!item || typeof item !== "object") return null;
  const it = item as RawItem;
  if (typeof it.question !== "string") return null;

  const answer =
    typeof it.answer === "string" ? it.answer.trim() : typeof it.modelAnswer === "string" ? it.modelAnswer.trim() : "";
  if (!answer) return null;

  return { question: it.question.trim(), answer };
}
