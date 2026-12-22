// Re-index notes onto the current embedding model (spec 5.13 / 7).
//
//   npm run rag:reindex-all -- --dry-run          counts only, sends nothing
//   npm run rag:reindex-all                       preview: prints what it would send, sends nothing
//   npm run rag:reindex-all -- --yes              send note/ingest.requested { reason: "reindex" } (rollout step)
//   ... --all                                     every note, even those already on the current model
//   ... --user=<userId>                           only that student's notes
//   ... --ignore-quota                            allow more than 600 estimated embedding requests
//
// The target database and host are printed first. By default only notes whose embeddingModel differs from
// EMBEDDING_MODEL (or is unset: the old 384-dim pipeline) are queued, at most 1 event per second. The
// estimate (ceil(chunks / 50) requests per note, 4 when unknown) must stay within 600 per run, because
// the Gemini embedding free tier allows 1,000 requests a day. The ingest function is a per-note
// singleton, so a duplicate event for a note being processed is dropped; notes with chunks stay "ready"
// (old chunks keep serving) while they are re-indexed. Decision logic: scripts/lib/reindex-all-core.ts.
import { loadEnvLocal } from "./lib/env-local.ts";
import { parseRolloutFlags } from "./lib/rollout.ts";
import { runReindexAll } from "./lib/reindex-all-core.ts";

loadEnvLocal();

const mongoose = (await import("mongoose")).default; // CommonJS: no detectable named exports
const { connectDB } = await import("@/lib/db");
const { Note } = await import("@/models/note.model");
const { Chunk } = await import("@/models/chunk.model");
const { EMBEDDING_MODEL_ID } = await import("@/lib/ai/embeddings");
const { inngest, NOTE_INGEST_REQUESTED } = await import("@/inngest/client");

async function main(): Promise<number> {
  const flags = parseRolloutFlags(process.argv.slice(2));
  await connectDB();
  try {
    const scope = flags.user ? { userId: flags.user } : {};
    const target = flags.all ? scope : { ...scope, embeddingModel: { $ne: EMBEDDING_MODEL_ID } };
    return await runReindexAll(flags, {
      target: { name: mongoose.connection.name, host: mongoose.connection.host },
      embeddingModel: EMBEDDING_MODEL_ID,
      summary: async () => {
        const byStatus = await Note.aggregate<{ _id: string | null; n: number }>([
          { $match: scope },
          { $group: { _id: "$status", n: { $sum: 1 } } },
        ]);
        return {
          notes: await Note.countDocuments(scope),
          byStatus: byStatus.map((s) => `${s._id ?? "unset"} ${s.n}`).join(", "),
          current: await Note.countDocuments({ ...scope, embeddingModel: EMBEDDING_MODEL_ID }),
          oldChunks: await Chunk.countDocuments({ ...scope, embeddingModel: { $ne: EMBEDDING_MODEL_ID } }),
        };
      },
      listTargets: async () => {
        const rows = await Note.find(target).select("_id userId chunkCount").sort({ createdAt: 1 }).lean();
        return rows.map((n) => ({ id: String(n._id), userId: n.userId, chunkCount: n.chunkCount }));
      },
      inngestMode:
        process.env.NODE_ENV === "development" ? "dev" : process.env.INNGEST_EVENT_KEY ? "cloud" : "unconfigured",
      send: async (note) => {
        await inngest.send({
          name: NOTE_INGEST_REQUESTED,
          data: { noteId: note.id, userId: note.userId, reason: "reindex" },
        });
      },
      sleep: (ms) => new Promise<void>((r) => setTimeout(r, ms)),
      log: (l) => console.log(l),
    });
  } finally {
    await mongoose.disconnect();
  }
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  },
);
