// src/lib/rag/retrieve.ts
import { Chunk } from "@/models/chunk.model";
import { Note } from "@/models/note.model";
import { embed, cosineSim } from "@/lib/embeddings";

const MIN_SCORE = 0.18;
const VECTOR_INDEX = process.env.VECTOR_INDEX || "chunk_vector_index";

export type RetrievedChunk = {
  text: string;
  noteId: string;
  score: number;
};

let warnedVectorFallback = false;
let warnedSilentEmptyAtlas = false;

export async function retrieve(
  userId: string,
  query: string,
  k = 5
): Promise<RetrievedChunk[]> {
  if (!query || !query.trim()) return [];
  const qVec = await embed(query);

  try {
    const atlasHits = await retrieveAtlas(userId, qVec, k);
    // A missing or misconfigured Atlas index (e.g. `userId` not declared as
    // a filterable field) doesn't throw -- $vectorSearch against it just
    // returns zero results, silently and indistinguishably from a genuine
    // "nothing relevant" answer. That's exactly what happened here: chat
    // context was empty for every message until this was caught. Whenever
    // Atlas comes back empty, cross-check with the in-memory path (cheap --
    // bounded by one user's own chunk count) before trusting it; if THAT
    // finds real matches, Atlas is silently broken and every previous
    // "empty" result was a lie, so this is worth a loud, visible warning
    // rather than failing the same invisible way forever.
    if (atlasHits.length === 0) {
      const fallbackHits = await retrieveInMemory(userId, qVec, k);
      if (fallbackHits.length > 0 && !warnedSilentEmptyAtlas) {
        warnedSilentEmptyAtlas = true;
        console.warn(
          `Atlas Vector Search on "${VECTOR_INDEX}" returned 0 results but matching chunks exist ` +
            `(found via in-memory fallback) -- the index is likely missing or misconfigured ` +
            `(check that "userId" is declared as a filter field). Using in-memory results for now.`
        );
      }
      return fallbackHits;
    }
    return atlasHits;
  } catch (err) {
    if (!warnedVectorFallback) {
      warnedVectorFallback = true;
      console.warn(
        `Atlas Vector Search unavailable (${(err as Error).message}); using in-memory retrieval. ` +
          `Create the "${VECTOR_INDEX}" vector index on the chunks collection to enable it.`
      );
    }
    return retrieveInMemory(userId, qVec, k);
  }
}

// NOTE: userId is a Clerk string, NOT a Mongoose ObjectId — filter by it directly.
// (The old pre-rewrite app cast this to `new mongoose.Types.ObjectId(userId)`,
// which does not apply here; Chunk.userId is a plain String field.)
async function retrieveAtlas(userId: string, qVec: number[], k: number) {
  const hits = await Chunk.aggregate([
    {
      $vectorSearch: {
        index: VECTOR_INDEX,
        path: "embedding",
        queryVector: qVec,
        numCandidates: Math.max(150, k * 30),
        limit: k,
        filter: { userId },
      },
    },
    {
      $project: {
        _id: 0,
        text: 1,
        noteId: 1,
        score: { $meta: "vectorSearchScore" },
      },
    },
  ]);
  // Atlas reports cosine as (1 + rawCosine) / 2 — convert back so MIN_SCORE means
  // the same thing on both the Atlas and in-memory paths.
  return hits
    .map((h) => ({ text: h.text, noteId: String(h.noteId), score: h.score * 2 - 1 }))
    .filter((h) => h.score >= MIN_SCORE);
}

async function retrieveInMemory(userId: string, qVec: number[], k: number) {
  const chunks = await Chunk.find({ userId }).select("text noteId embedding");
  if (!chunks.length) return [];
  const scored = chunks.map((c) => ({
    text: c.text,
    noteId: String(c.noteId),
    score: cosineSim(qVec, c.embedding),
  }));
  scored.sort((a, b) => b.score - a.score);
  return scored.filter((s) => s.score >= MIN_SCORE).slice(0, k);
}

// Lightweight corpus awareness: unlike retrieve() (top-k passages matching a
// specific query), this gives the model the full list of the user's ready
// notes regardless of what was asked, so it can answer meta-questions
// ("what notes do I have?", "which one covers X?") that a narrow chunk
// match wouldn't surface anything for.
export async function listNoteTitles(userId: string): Promise<{ noteId: string; title: string }[]> {
  const notes = await Note.find({ userId, status: "ready" }).select("title");
  return notes.map((n) => ({ noteId: String(n._id), title: n.title }));
}

// Similarity search only surfaces passages that resemble the wording of the
// question, so it silently fails "read me page 1", "summarize the whole
// note", or anything about a note's structure rather than its content -- and
// a generic filename like "1.pdf" gives it nothing to go on either. When a
// user's whole corpus is small enough to just hand to the model outright, do
// that instead of gambling on retrieval: real, guaranteed access beats a
// best-effort excerpt search every time. Only bypassed for corpora too large
// to fit in context, where retrieve()'s narrower search is the fallback.
const MAX_FULL_CONTEXT_CHARS = 60_000;

export type FullNoteContext = { noteId: string; title: string; text: string };

export async function getFullNotesContext(userId: string): Promise<FullNoteContext[] | null> {
  const notes = await Note.find({ userId, status: "ready" }).select("title extractedText");
  if (!notes.length) return null;

  const totalChars = notes.reduce((sum, n) => sum + (n.extractedText?.length ?? 0), 0);
  if (totalChars > MAX_FULL_CONTEXT_CHARS) return null;

  return notes.map((n) => ({ noteId: String(n._id), title: n.title, text: n.extractedText ?? "" }));
}

export async function sourcesFromHits(
  hits: RetrievedChunk[]
): Promise<{ noteId: string; noteName: string }[]> {
  const uniqueNoteIds = [...new Set(hits.map((h) => h.noteId))];
  const notes = await Note.find({ _id: { $in: uniqueNoteIds } }).select("title");
  const titleById = new Map(notes.map((n) => [String(n._id), n.title]));

  const seen = new Set<string>();
  const out: { noteId: string; noteName: string }[] = [];
  for (const h of hits) {
    if (seen.has(h.noteId)) continue;
    seen.add(h.noteId);
    out.push({ noteId: h.noteId, noteName: titleById.get(h.noteId) ?? "Untitled note" });
  }
  return out;
}
