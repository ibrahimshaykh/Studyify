// Tenant-safe vector retrieval (spec sections 5.8 and 7). Callers must have connected to MongoDB (connectDB()).
//
// Tenant isolation has three independent barriers:
//  1. `$vectorSearch.filter.userId` is always set, so Atlas only scores this user's chunks.
//  2. Every hit's chunk is projected with its own `userId`; hits whose chunk userId differs are dropped.
//  3. Every hit's note is re-loaded with `{ _id, userId, status: "ready" }`; hits whose note is not
//     found for this user (or whose ingestVersion is not the note's live version) are dropped.
import { Types } from "mongoose";
import { Chunk } from "@/models/chunk.model";
import { Note } from "@/models/note.model";
import { embedQuery } from "@/lib/ai/embeddings";
import { isRateLimitError, rateLimitResetOf } from "@/lib/ai/rate-limit-info";
import { rerank, type Hit } from "./rerank";
import { ensureVectorIndexOnce } from "./vector-index-runtime";
import type { Citation, Loc } from "./types";

/** Assumed wait when an embedding 429 carries no reset info (Gemini's limits are mostly per minute). */
const UNKNOWN_RESET_MS = 60_000;

export class RetrievalUnavailableError extends Error {
  /** Set when search is paused by the embedding rate limit: when it resets (ISO). */
  readonly resetAt?: string;

  constructor(message = "Note search is temporarily unavailable.", options?: { cause?: unknown; resetAt?: string }) {
    super(message, options);
    this.name = "RetrievalUnavailableError";
    this.resetAt = options?.resetAt;
  }
}

const DEFAULT_K = 6;
const NUM_CANDIDATES = 200;
const LIMIT = 24;
// Tuned by scripts/rag-eval.ts (2026-12-16, gemini-embedding-2 at 768 dims). Answering chunks scored
// 0.842-0.899 on the tuning set and 0.832-0.888 on a held-out set of paraphrases, Urdu and Roman-Urdu
// questions; off-topic questions' best chunks (English, Urdu, Roman Urdu) scored 0.764-0.792. Recall@6
// >= 0.9 on both sets with no off-topic citations holds for 0.80-0.83; 0.81 sits near the middle of
// that gap (about 0.02 of margin each side). The eval corpus is small (26 chunks): re-run it after
// changing the embedding model, dimensions or chunking.
const DEFAULT_MIN_SCORE = 0.81;
const SNIPPET_MAX = 240;
const INDEX_CACHE_TTL_MS = 5 * 60_000;
const OBJECT_ID = /^[0-9a-f]{24}$/i;

/**
 * Tenant boundary guard. Both isolation barriers filter on `userId`; an undefined value would be
 * dropped from the query under `ignoreUndefined=true` and match every tenant. A missing userId is a
 * programming error, so this throws a plain Error (not RetrievalUnavailableError).
 */
function assertUserId(userId: unknown): asserts userId is string {
  if (typeof userId !== "string" || !userId.trim()) throw new Error("retrieve: userId is required");
}

function vectorIndexName(): string {
  return process.env.VECTOR_INDEX || "chunk_vector_index";
}

/** Atlas cosine score scale ((1 + cos) / 2, 0..1): used as-is, never converted. */
function minScore(): number {
  const n = Number(process.env.RAG_MIN_SCORE);
  return process.env.RAG_MIN_SCORE && Number.isFinite(n) ? n : DEFAULT_MIN_SCORE;
}

// Only positive results are cached, so a newly built index is picked up on the next request.
let indexOkUntil: { name: string; until: number } | null = null;

/** Test seam: forget the cached index check. */
export function __resetIndexCacheForTests(): void {
  indexOkUntil = null;
}

// $vectorSearch on a missing index silently returns [] — so check it explicitly first.
async function ensureIndexQueryable(): Promise<void> {
  const name = vectorIndexName();
  if (indexOkUntil && indexOkUntil.name === name && Date.now() < indexOkUntil.until) return;
  // Self-healing: creates (or fixes) the index in the background, once per process. Never awaited here:
  // retrieval stays unavailable until the index is queryable.
  void ensureVectorIndexOnce();
  let listed: { name?: string; queryable?: boolean }[];
  try {
    listed = await Chunk.collection.listSearchIndexes(name).toArray();
  } catch (cause) {
    throw new RetrievalUnavailableError(`Could not list search indexes for "${name}".`, { cause });
  }
  const index = listed.find((i) => i.name === name);
  if (!index) throw new RetrievalUnavailableError(`Vector index "${name}" is missing.`);
  if (index.queryable !== true) throw new RetrievalUnavailableError(`Vector index "${name}" is not queryable.`);
  indexOkUntil = { name, until: Date.now() + INDEX_CACHE_TTL_MS };
}

/** Drops invalid and foreign note ids; returns the owned ones in input order, deduped. */
export async function resolveOwnedNoteIds(userId: string, noteIds: string[]): Promise<string[]> {
  assertUserId(userId);
  const valid = [...new Set(noteIds.filter((id) => typeof id === "string" && OBJECT_ID.test(id)).map((id) => id.toLowerCase()))];
  if (valid.length === 0) return [];
  const owned = await Note.find({ _id: { $in: valid.map((id) => new Types.ObjectId(id)) }, userId })
    .select("_id")
    .lean();
  const ownedSet = new Set(owned.map((n) => String(n._id)));
  return valid.filter((id) => ownedSet.has(id));
}

/** Titles of the user's ready notes, newest first. */
export async function listNoteTitles(userId: string, limit = 50): Promise<string[]> {
  assertUserId(userId);
  const notes = await Note.find({ userId, status: "ready" }).sort({ createdAt: -1 }).limit(limit).select("title").lean();
  return notes.map((n) => n.title);
}

/** Whitespace-collapsed text, at most 240 chars; cut at a word boundary with "\u2026" when truncated. */
export function makeSnippet(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= SNIPPET_MAX) return flat;
  const room = SNIPPET_MAX - 1; // leave space for the ellipsis
  const space = flat.lastIndexOf(" ", room);
  const cut = space > 0 ? flat.slice(0, space) : flat.slice(0, room);
  return cut.trimEnd() + "\u2026";
}

type RawHit = {
  _id: unknown;
  noteId: unknown;
  userId?: unknown;
  ingestVersion: number;
  text: string;
  sourceName?: string | null;
  sourceUrl?: string | null;
  loc?: Loc | null;
  score: number;
};

export type RetrieveOptions = { userId: string; query: string; noteIds?: string[]; k?: number };
export type RetrievalResult = { citations: Citation[]; texts: Map<string, string> };

/**
 * Full retrieval: citations plus each citation's full chunk text keyed by citation id ("S1"...),
 * for the context builder. Throws RetrievalUnavailableError when search can't run.
 * `noteIds` scopes the search; an empty array means "all notes"; ids not owned by the user are ignored,
 * and if none are owned the result is empty.
 */
export async function retrieveWithTexts(opts: RetrieveOptions): Promise<RetrievalResult> {
  const { userId } = opts;
  assertUserId(userId);
  const empty: RetrievalResult = { citations: [], texts: new Map() };
  const query = (opts.query ?? "").trim();
  const k = opts.k ?? DEFAULT_K;
  if (!query || k <= 0) return empty;

  let owned: string[] = [];
  if (opts.noteIds && opts.noteIds.length > 0) {
    owned = await resolveOwnedNoteIds(userId, opts.noteIds);
    if (owned.length === 0) return empty;
  }

  await ensureIndexQueryable();

  let queryVector: number[];
  try {
    queryVector = await embedQuery(query);
  } catch (cause) {
    const resetAt = isRateLimitError(cause)
      ? (rateLimitResetOf(cause)?.resetAt ?? new Date(Date.now() + UNKNOWN_RESET_MS).toISOString())
      : undefined;
    throw new RetrievalUnavailableError("Could not embed the query.", { cause, resetAt });
  }

  const filter: Record<string, unknown> = { userId };
  if (owned.length) filter.noteId = { $in: owned.map((id) => new Types.ObjectId(id)) };

  let raw: RawHit[];
  try {
    raw = await Chunk.aggregate<RawHit>([
      {
        $vectorSearch: {
          index: vectorIndexName(),
          path: "embedding",
          queryVector,
          numCandidates: NUM_CANDIDATES,
          limit: LIMIT,
          filter,
        },
      },
      {
        $project: {
          _id: 1,
          noteId: 1,
          userId: 1,
          ingestVersion: 1,
          text: 1,
          sourceName: 1,
          sourceUrl: 1,
          loc: 1,
          score: { $meta: "vectorSearchScore" },
        },
      },
    ]);
  } catch (cause) {
    throw new RetrievalUnavailableError("Vector search failed.", { cause });
  }

  const threshold = minScore();
  const above = raw.filter(
    (h) => h.userId === userId && typeof h.score === "number" && h.score >= threshold,
  );
  if (above.length === 0) return empty;

  // Live-version post-filter: chunks of an in-progress (or superseded) ingestion are already in the
  // index, so keep only hits whose ingestVersion is the owning ready note's live version.
  const hitNoteIds = [...new Set(above.map((h) => String(h.noteId)))];
  const notes = await Note.find({ _id: { $in: hitNoteIds.map((id) => new Types.ObjectId(id)) }, userId, status: "ready" })
    .select("ingestVersion title")
    .lean();
  const live = new Map(notes.map((n) => [String(n._id), n]));

  const hits: Hit[] = [];
  for (const h of above) {
    const noteId = String(h.noteId);
    const note = live.get(noteId);
    if (!note || h.ingestVersion !== note.ingestVersion) continue;
    hits.push({
      chunkId: String(h._id),
      noteId,
      text: h.text,
      loc: h.loc ?? { kind: "none", label: "" },
      sourceName: h.sourceName || note.title,
      ...(h.sourceUrl ? { sourceUrl: h.sourceUrl } : {}),
      score: h.score,
    });
  }

  const texts = new Map<string, string>();
  const citations = rerank(hits, query, k).map((h, i): Citation => {
    const id = `S${i + 1}`;
    texts.set(id, h.text);
    return {
      id,
      noteId: h.noteId,
      sourceName: h.sourceName,
      ...(h.sourceUrl ? { sourceUrl: h.sourceUrl } : {}),
      locLabel: h.loc.label,
      snippet: makeSnippet(h.text),
      score: h.score,
      chunkId: h.chunkId,
      ...(h.loc.kind === "page" && typeof h.loc.start === "number"
        ? { page: { start: h.loc.start, end: h.loc.end ?? h.loc.start } }
        : {}),
    };
  });
  return { citations, texts };
}

/** Citations only; see retrieveWithTexts. */
export async function retrieve(opts: RetrieveOptions): Promise<Citation[]> {
  assertUserId(opts.userId);
  return (await retrieveWithTexts(opts)).citations;
}
