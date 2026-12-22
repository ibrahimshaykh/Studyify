import { embed, embedMany } from "ai";
import type { EmbeddingModelV4 } from "@ai-sdk/provider";
import { createGoogle } from "@ai-sdk/google";

function readDims(): number {
  const raw = process.env.EMBEDDING_DIMS;
  if (raw === undefined || raw === "") return 768;
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) throw new Error(`Invalid EMBEDDING_DIMS: "${raw}" (expected a positive integer)`);
  return n;
}

export const EMBEDDING_DIMS: number = readDims();
export const EMBEDDING_MODEL_ID: string = process.env.EMBEDDING_MODEL || "gemini-embedding-2";

/** Gemini Embedding free tier: 30K tokens/min; 50 chunks of <= 1,000 chars stay well under it. */
const MAX_TEXTS_PER_CALL = 50;
const MAX_PARALLEL_CALLS = 2;
// gemini-embedding-2 has no taskType; the task is expressed through these text prefixes.
const DOCUMENT_PREFIX = "title: none | text: ";
const QUERY_PREFIX = "task: search result | query: ";

export class EmbeddingDimensionError extends Error {
  constructor(expected: number, actual: number) {
    super(`Embedding has ${actual} dimensions, expected ${expected}.`);
    this.name = "EmbeddingDimensionError";
  }
}

let modelOverride: EmbeddingModelV4 | null = null;

/** Test seam: inject an embedding model (pass null to restore the real Gemini model). */
export function __setEmbeddingModelForTests(model: EmbeddingModelV4 | null): void {
  modelOverride = model;
}

function getModel(): EmbeddingModelV4 {
  return modelOverride ?? createGoogle({ apiKey: process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim() }).embeddingModel(EMBEDDING_MODEL_ID);
}

const providerOptions = { google: { outputDimensionality: EMBEDDING_DIMS } };

function check(vectors: number[][]): number[][] {
  for (const v of vectors) if (v.length !== EMBEDDING_DIMS) throw new EmbeddingDimensionError(EMBEDDING_DIMS, v.length);
  return vectors;
}

export async function embedDocuments(texts: string[]): Promise<number[][]> {
  if (texts.length > MAX_TEXTS_PER_CALL) throw new Error(`embedDocuments accepts at most ${MAX_TEXTS_PER_CALL} texts per call (got ${texts.length}).`);
  if (texts.length === 0) return [];
  const { embeddings } = await embedMany({
    model: getModel(),
    values: texts.map((t) => DOCUMENT_PREFIX + t),
    maxParallelCalls: MAX_PARALLEL_CALLS,
    // Ingestion only: Inngest retries the step (at the parsed reset for a 429), so no SDK backoff first.
    maxRetries: 0,
    providerOptions,
  });
  return check(embeddings);
}

export async function embedQuery(text: string): Promise<number[]> {
  const { embedding } = await embed({ model: getModel(), value: QUERY_PREFIX + text, providerOptions });
  return check([embedding])[0];
}
