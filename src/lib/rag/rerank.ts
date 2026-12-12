import type { Loc } from "./types";

export type Hit = {
  chunkId: string;
  noteId: string;
  text: string;
  loc: Loc;
  sourceName: string;
  sourceUrl?: string;
  score: number;
};

export const KEYWORD_BOOST = 0.03;
export const MMR_LAMBDA = 0.7;
/** Hits at least this similar to an already-picked hit are dropped outright. */
export const NEAR_DUPLICATE = 0.9;

const STOPWORDS = new Set(
  (
    "the and for are but not you your yours with what which who whom whose when where why how this that these those " +
    "was were has have had does did doing done can could should would will shall may might must from into onto about " +
    "over under than then there their them they its our ours out all any each few more most other some such only " +
    "own same too very just also been being here hers his him her she one two use used using get got let lets " +
    "please tell show give explain describe define me my mine yes no"
  ).split(" "),
);

function tokenize(text: string): string[] {
  return text.toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
}

/** Query keywords: lowercased, unique, >= 3 chars, stopwords removed. */
export function queryKeywords(query: string): string[] {
  return [...new Set(tokenize(query).filter((w) => w.length >= 3 && !STOPWORDS.has(w)))];
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 && b.size === 0) return 0;
  let shared = 0;
  for (const t of a) if (b.has(t)) shared++;
  return shared / (a.size + b.size - shared);
}

/** Text-overlap similarity (Jaccard over word sets), 0..1. */
export function textSimilarity(a: string, b: string): number {
  return jaccard(new Set(tokenize(a)), new Set(tokenize(b)));
}

/**
 * Lexical boost + MMR. Pure: returns the input Hit objects (unchanged) in final order, at most k.
 * relevance = score + KEYWORD_BOOST * (fraction of query keywords in the hit's words);
 * MMR picks argmax(λ·relevance − (1−λ)·max similarity to already-picked hits).
 */
export function rerank(hits: Hit[], query: string, k: number): Hit[] {
  if (k <= 0 || hits.length === 0) return [];
  const keywords = queryKeywords(query);

  const pool = hits.map((hit) => {
    const words = new Set(tokenize(hit.text));
    const matched = keywords.length ? keywords.filter((w) => words.has(w)).length / keywords.length : 0;
    return { hit, words, relevance: hit.score + KEYWORD_BOOST * matched };
  });

  const picked: typeof pool = [];
  while (picked.length < k && pool.length > 0) {
    let bestIdx = -1;
    let bestValue = -Infinity;
    for (let i = 0; i < pool.length; i++) {
      const maxSim = picked.reduce((m, p) => Math.max(m, jaccard(pool[i].words, p.words)), 0);
      if (maxSim >= NEAR_DUPLICATE) {
        pool.splice(i--, 1);
        continue;
      }
      const value = MMR_LAMBDA * pool[i].relevance - (1 - MMR_LAMBDA) * maxSim;
      if (value > bestValue) {
        bestValue = value;
        bestIdx = i;
      }
    }
    if (bestIdx < 0) break;
    picked.push(pool.splice(bestIdx, 1)[0]);
  }
  return picked.map((p) => p.hit);
}
