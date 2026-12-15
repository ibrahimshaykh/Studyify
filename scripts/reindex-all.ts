// Re-index notes onto the current embedding model (spec 5.13 / 7).
//
//   npm run rag:reindex-all -- --dry-run    counts only, sends nothing
//   npm run rag:reindex-all                 send note/ingest.requested { reason: "reindex" } (rollout step)
//   npm run rag:reindex-all -- --all        every note, even those already on the current model
//   ... -- --user=<userId>                  only that student's notes
//
// By default only notes whose embeddingModel differs from EMBEDDING_MODEL (or is unset: the old 384-dim
// pipeline) are queued. Events go out at most 1 per second. The ingest function is a per-note singleton,
// so a duplicate event for a note that is already being processed is dropped by Inngest. Notes with
// chunks stay "ready" (old chunks keep serving) while they are re-indexed.
import { loadEnvLocal } from "./lib/env-local.ts";

loadEnvLocal();

const mongoose = (await import("mongoose")).default; // CommonJS: no detectable named exports
const { connectDB } = await import("@/lib/db");
const { Note } = await import("@/models/note.model");
const { Chunk } = await import("@/models/chunk.model");
const { EMBEDDING_MODEL_ID } = await import("@/lib/ai/embeddings");
const { inngest, NOTE_INGEST_REQUESTED } = await import("@/inngest/client");

const SEND_GAP_MS = 1000;
const dryRun = process.argv.includes("--dry-run");
const all = process.argv.includes("--all");
const user = process.argv.find((a) => a.startsWith("--user="))?.slice("--user=".length);
if (user !== undefined && !user.trim()) throw new Error("--user needs a userId");
const scope = user ? { userId: user } : {};
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function main(): Promise<void> {
  await connectDB();
  try {
    const target = all ? scope : { ...scope, embeddingModel: { $ne: EMBEDDING_MODEL_ID } };
    const notes = await Note.countDocuments(scope);
    const byStatus = await Note.aggregate<{ _id: string | null; n: number }>([
      { $match: scope },
      { $group: { _id: "$status", n: { $sum: 1 } } },
    ]);
    const current = await Note.countDocuments({ ...scope, embeddingModel: EMBEDDING_MODEL_ID });
    const toQueue = await Note.countDocuments(target);
    const oldChunks = await Chunk.countDocuments({ ...scope, embeddingModel: { $ne: EMBEDDING_MODEL_ID } });
    const users = (await Note.distinct("userId", target)).length;

    const line = (label: string, value: string | number) => console.log(`${label.padEnd(34)}${value}`);
    if (user) line("scope:", `userId ${user}`);
    line("embedding model:", EMBEDDING_MODEL_ID);
    line("notes:", `${notes} (${byStatus.map((s) => `${s._id ?? "unset"} ${s.n}`).join(", ") || "none"})`);
    line("  already on the current model:", current);
    line(`  to queue${all ? " (--all)" : ""}:`, `${toQueue} across ${users} students`);
    line("chunks from other/older models:", oldChunks);
    line("estimated send time:", `~${Math.ceil((toQueue * SEND_GAP_MS) / 1000)} s`);
    if (dryRun) {
      console.log("\n--dry-run: nothing sent.");
      return;
    }

    const toDevServer = process.env.NODE_ENV === "development";
    if (!toDevServer && !process.env.INNGEST_EVENT_KEY) {
      throw new Error("INNGEST_EVENT_KEY is not set (or run with NODE_ENV=development to use the local Inngest dev server).");
    }
    console.log(`\nsending to ${toDevServer ? "the local Inngest dev server" : "Inngest Cloud"}...`);

    let sent = 0;
    const cursor = Note.find(target).select("_id userId").sort({ createdAt: 1 }).lean().cursor();
    for await (const note of cursor as AsyncIterable<{ _id: unknown; userId: string }>) {
      await inngest.send({
        name: NOTE_INGEST_REQUESTED,
        data: { noteId: String(note._id), userId: note.userId, reason: "reindex" },
      });
      sent++;
      if (sent % 25 === 0) console.log(`  ${sent}/${toQueue}`);
      await sleep(SEND_GAP_MS);
    }
    console.log(`sent ${sent} reindex events.`);
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
