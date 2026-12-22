// @vitest-environment node
//
// Live smoke test against the real Atlas index and the real Gemini embedding API.
// Skipped unless RAG_LIVE=1:  RAG_LIVE=1 npx vitest run src/lib/rag/live.test.ts --maxWorkers=1 --no-file-parallelism
// Uses throwaway userIds (live-<timestamp>...) in the configured dev database and deletes everything it
// wrote in afterAll (and on SIGINT/SIGTERM). Refuses to run unless the database is studify_dev or its name
// contains dev/test. About 4 embedding requests per run.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadEnvLocal } from "../../../scripts/lib/env-local";
import { isDevDatabase } from "../../../scripts/lib/rollout";

const LIVE = process.env.RAG_LIVE === "1";
const T = 120_000;

const stamp = Date.now();
const USER = `live-${stamp}`;
const OTHER = `live-${stamp}-other`;

const TEXTS = {
  mito:
    "Mitochondria are the organelles that produce most of the cell's ATP. During aerobic cellular respiration, " +
    "the Krebs cycle and the electron transport chain on the inner membrane turn glucose and oxygen into ATP.",
  photo:
    "Photosynthesis happens in chloroplasts. Chlorophyll absorbs light energy, water is split to release oxygen, " +
    "and the Calvin cycle fixes carbon dioxide into sugar.",
  revolution:
    "The French Revolution began in 1789 when the Estates-General met at Versailles. The storming of the " +
    "Bastille on 14 July became its symbol, and the monarchy was abolished in 1792.",
};
const QUERY = "Which organelle makes ATP for the cell?";

type Mods = {
  mongoose: typeof import("mongoose").default;
  connectDB: typeof import("@/lib/db").connectDB;
  Note: typeof import("@/models/note.model").Note;
  Chunk: typeof import("@/models/chunk.model").Chunk;
  emb: typeof import("@/lib/ai/embeddings");
  retrieve: typeof import("./retrieve");
  vi: typeof import("./vector-index");
};
let m: Mods;
const ids: Record<string, string> = {};

// Only this run's throwaway users. Memoised: afterAll and a signal handler may both call it.
let cleaning: Promise<number> | null = null;
function cleanup(): Promise<number> {
  return (cleaning ??= (async () => {
    const users = { userId: { $in: [USER, OTHER] } };
    await m.Chunk.deleteMany(users);
    await m.Note.deleteMany(users);
    return (await m.Chunk.countDocuments(users)) + (await m.Note.countDocuments(users));
  })());
}
const onSignal = (signal: string) => {
  console.error(`[live] ${signal}: cleaning up before exit`);
  void cleanup().finally(() => process.exit(130));
};

async function seedNote(userId: string, title: string, texts: string[], vectors: number[][]): Promise<string> {
  const note = await m.Note.create({
    userId,
    title,
    storageKey: "live-test://none",
    fileType: "txt",
    sizeBytes: 1,
    status: "ready",
    chunkCount: texts.length,
    ingestVersion: 1,
    embeddingModel: m.emb.EMBEDDING_MODEL_ID,
  });
  await m.Chunk.insertMany(
    texts.map((text, i) => ({
      userId,
      noteId: note._id,
      text,
      embedding: vectors[i],
      chunkIndex: i,
      ingestVersion: 1,
      embeddingModel: m.emb.EMBEDDING_MODEL_ID,
      sourceName: title,
      loc: { kind: "page", start: i + 1, end: i + 1, label: `p. ${i + 1}` },
    })),
  );
  return String(note._id);
}

describe.skipIf(!LIVE)("RAG live (Atlas + Gemini)", () => {
  beforeAll(async () => {
    loadEnvLocal();
    m = {
      mongoose: (await import("mongoose")).default,
      connectDB: (await import("@/lib/db")).connectDB,
      Note: (await import("@/models/note.model")).Note,
      Chunk: (await import("@/models/chunk.model")).Chunk,
      emb: await import("@/lib/ai/embeddings"),
      retrieve: await import("./retrieve"),
      vi: await import("./vector-index"),
    };
    await m.connectDB();
    const dbName = m.mongoose.connection.name;
    if (!isDevDatabase(dbName)) {
      await m.mongoose.disconnect();
      throw new Error(`refusing to write live-test data to database "${dbName}": use studify_dev or a *dev*/*test* database`);
    }
    process.once("SIGINT", onSignal);
    process.once("SIGTERM", onSignal);
  }, T);

  afterAll(async () => {
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
    if (!m || m.mongoose.connection.readyState !== 1) return;
    const left = await cleanup();
    console.log(`[live] cleanup: ${left} documents left for ${USER} / ${OTHER}`);
    await m.mongoose.disconnect();
  }, T);

  it("the vector index is queryable with the 768-dim cosine definition", async () => {
    const name = process.env.VECTOR_INDEX || "chunk_vector_index";
    const listed = (await m.Chunk.collection.listSearchIndexes(name).toArray()) as { name: string; queryable?: boolean }[];
    const index = listed.find((i) => i.name === name);
    expect(index?.queryable).toBe(true);
    expect(m.vi.indexMatches(index!, 768)).toBe(true);
  }, T);

  it("gemini-embedding-2 accepts outputDimensionality 768 and returns 768-d vectors; seeds, then retrieves", async () => {
    expect(m.emb.EMBEDDING_DIMS).toBe(768);
    let t = performance.now();
    const docs = await m.emb.embedDocuments([TEXTS.mito, TEXTS.photo, TEXTS.revolution]);
    const embedDocsMs = performance.now() - t;
    expect(docs).toHaveLength(3);
    for (const v of docs) expect(v).toHaveLength(768);

    ids.a = await seedNote(USER, "Cell biology", [TEXTS.mito, TEXTS.photo], [docs[0], docs[1]]);
    ids.b = await seedNote(USER, "European history", [TEXTS.revolution], [docs[2]]);
    // Another tenant holding the very text that answers the query: must never be returned.
    ids.other = await seedNote(OTHER, "Someone else's biology", [TEXTS.mito], [docs[0]]);

    t = performance.now();
    const qv = await m.emb.embedQuery(QUERY);
    const embedQueryMs = performance.now() - t;
    expect(qv).toHaveLength(768);

    // Atlas indexes new documents asynchronously: wait until all 4 seeded chunks are searchable.
    const name = process.env.VECTOR_INDEX || "chunk_vector_index";
    const deadline = Date.now() + 90_000;
    let raw: { userId: string; text: string; score: number }[] = [];
    let searchMs = 0;
    for (;;) {
      t = performance.now();
      raw = await m.Chunk.aggregate([
        {
          $vectorSearch: {
            index: name,
            path: "embedding",
            queryVector: qv,
            numCandidates: 200,
            limit: 24,
            filter: { userId: { $in: [USER, OTHER] } },
          },
        },
        { $project: { _id: 0, userId: 1, text: 1, score: { $meta: "vectorSearchScore" } } },
      ]);
      searchMs = performance.now() - t;
      if (raw.length >= 4 || Date.now() > deadline) break;
      await new Promise((r) => setTimeout(r, 1500));
    }
    expect(raw.length).toBe(4);
    console.log(
      `[live] embedDocuments(3) ${embedDocsMs.toFixed(0)} ms, embedQuery ${embedQueryMs.toFixed(0)} ms, ` +
        `$vectorSearch ${searchMs.toFixed(0)} ms; raw scores: ` +
        raw.map((r) => `${r.userId === USER ? "own" : "other"}:${r.text.slice(0, 12)}=${r.score.toFixed(3)}`).join(", "),
    );

    t = performance.now();
    const res = await m.retrieve.retrieveWithTexts({ userId: USER, query: QUERY, k: 6 });
    console.log(`[live] retrieveWithTexts ${(performance.now() - t).toFixed(0)} ms, ${res.citations.length} citations`);
    expect(res.citations.length).toBeGreaterThan(0);
    const top = res.citations[0];
    expect(top.noteId).toBe(ids.a);
    expect(top.locLabel).toBe("p. 1");
    expect(top.sourceName).toBe("Cell biology");
    expect(res.texts.get("S1")).toBe(TEXTS.mito);
    // Tenant isolation: only this user's notes.
    for (const c of res.citations) expect([ids.a, ids.b]).toContain(c.noteId);
  }, T);

  it("noteIds scope the search to the chosen notes", async () => {
    expect(ids.b).toBeTruthy();
    const res = await m.retrieve.retrieveWithTexts({ userId: USER, query: QUERY, noteIds: [ids.b], k: 6 });
    for (const c of res.citations) expect(c.noteId).toBe(ids.b);
  }, T);
});
