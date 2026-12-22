// Self-healing Atlas vector index (spec 5.12). Production's MONGODB_URI can't be read by any tool, so the
// index can't be created out-of-band there: the first retrieval or ingestion in a server process checks it
// and, if it is missing or has the wrong definition, creates it in the background. Retrieval keeps throwing
// RetrievalUnavailableError until the index is queryable; ingestion may write chunks before it exists.
// `npm run rag:index` stays the local tool.
//
// RAG_INDEX_AUTOFIX=0 is a kill switch for the destructive part: a missing index is still created, but an
// index with a different definition is only reported (console.warn), never dropped and recreated.
//
// Known limitations (accepted; the cost of being wrong is "search stays unavailable until a restart"):
// - The memo is permanent after a success: if the index is dropped later, this process won't recreate
//   it; retrieval reports it unavailable until a new process (deploy / cold start) runs the check again.
// - The work is fire-and-forget with no waitUntil/after(): on serverless the instance can be frozen once
//   the response is sent. If that happens after createSearchIndex was sent, Atlas builds the index anyway;
//   if it happens before, the memo stays pending in that warm instance and another instance (or the next
//   cold start) creates it. Polling until queryable is best effort only.
import type { Collection } from "mongodb";
import { connectDB } from "@/lib/db";
import { Chunk } from "@/models/chunk.model";
import { EMBEDDING_DIMS } from "@/lib/ai/embeddings";
import { ensureCollection, ensureVectorIndex, indexMatches, type Listed } from "./vector-index";

export type IndexTarget = {
  collection: Collection;
  db: { createCollection: (name: string) => Promise<unknown> };
  collectionName: string;
};

/** After a failed attempt, wait this long before trying again (each request would otherwise retry). */
const RETRY_COOLDOWN_MS = 60_000;

let inflight: Promise<void> | null = null;
let failedAt = 0;

/** Test seam: forget the memoised attempt and the cooldown. */
export function __resetVectorIndexOnceForTests(): void {
  inflight = null;
  failedAt = 0;
}

async function defaultTarget(): Promise<IndexTarget> {
  await connectDB();
  const db = Chunk.db.db;
  if (!db) throw new Error("MongoDB connection has no database handle");
  return {
    collection: Chunk.collection as unknown as Collection,
    db,
    collectionName: Chunk.collection.collectionName,
  };
}

async function run(getTarget: () => Promise<IndexTarget>): Promise<void> {
  const name = process.env.VECTOR_INDEX || "chunk_vector_index";
  const dims = EMBEDDING_DIMS;
  const { collection, db, collectionName } = await getTarget();
  const listed = (await collection.listSearchIndexes(name).toArray()) as Listed[];
  const current = listed.find((i) => i.name === name);
  // Present with the right definition (queryable or still building): nothing to do.
  if (current && indexMatches(current, dims)) return;
  if (current && process.env.RAG_INDEX_AUTOFIX === "0") {
    console.warn(
      `[rag] vector index "${name}" does not match the expected ${dims}-dim definition; RAG_INDEX_AUTOFIX=0, leaving it as is`,
    );
    return;
  }

  console.info("[rag] creating vector index");
  await ensureCollection(db, collectionName);
  await ensureVectorIndex(collection, { name, dims });
  console.info("[rag] vector index ready");
}

/**
 * Makes sure the vector index exists, once per process. Never rejects and never throws: callers fire it
 * and forget it (`void ensureVectorIndexOnce()`). Concurrent callers share one attempt; a failed attempt
 * is logged and retried by the first call after a 60 s cooldown.
 */
export function ensureVectorIndexOnce(getTarget: () => Promise<IndexTarget> = defaultTarget): Promise<void> {
  if (inflight) return inflight;
  if (failedAt && Date.now() - failedAt < RETRY_COOLDOWN_MS) return Promise.resolve();
  inflight = run(getTarget).catch((err: unknown) => {
    failedAt = Date.now();
    inflight = null;
    console.error("[rag] vector index setup failed:", err instanceof Error ? err.message : String(err));
  });
  return inflight;
}
