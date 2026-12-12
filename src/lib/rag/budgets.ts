// Free-tier token budgets (Groq: 8,000 tokens/minute per model). Paid tiers raise them via env.
function positiveInt(name: string, fallback: number): number {
  const raw = process.env[name]?.trim();
  if (!raw || !/^\d+$/.test(raw)) return fallback;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n > 0 ? n : fallback;
}

export const DEFAULT_CONTEXT_CHARS = 12000; // about 3k tokens of note text
export const DEFAULT_HISTORY_CHARS = 8000; // about 2k tokens of history
export const DEFAULT_TOP_K = 5;

export const contextChars = () => positiveInt("RAG_CONTEXT_CHARS", DEFAULT_CONTEXT_CHARS);
export const historyChars = () => positiveInt("RAG_HISTORY_CHARS", DEFAULT_HISTORY_CHARS);
export const topK = () => positiveInt("RAG_TOP_K", DEFAULT_TOP_K);
