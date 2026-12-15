// One-time migration (spec 5.13): copies the legacy embedded `Conversation.messages` into ChatMessage rows.
//
//   npm run rag:migrate-conversations -- --dry-run    counts only, writes nothing
//   npm run rag:migrate-conversations                 migrate (a rollout step, run after deploy)
//   ... -- --user=<userId>                            only that student's conversations
//
// Idempotent by (conversationId, legacy index): each row is upserted with $setOnInsert on
// { conversationId, userId, legacyIndex }, so re-runs and partial runs never duplicate. Rows keep the
// legacy message's createdAt, so they sort before anything sent with the new chat. Text becomes one text
// part; an assistant message's old sourceNoteIds become citations (locLabel "", empty snippet) for the
// notes the user still has. The embedded messages are left in place.
import { loadEnvLocal } from "./lib/env-local.ts";

loadEnvLocal();

const mongoose = (await import("mongoose")).default; // CommonJS: no detectable named exports
const { connectDB } = await import("@/lib/db");
const { Conversation } = await import("@/models/conversation.model");
const { ChatMessage } = await import("@/models/chat-message.model");
const { Note } = await import("@/models/note.model");

type Id = InstanceType<typeof mongoose.Types.ObjectId>;
type LegacyMessage = { role: "user" | "assistant"; content?: string | null; sourceNoteIds?: Id[] | null; createdAt?: Date | null };
type LegacyConversation = { _id: Id; userId: string; createdAt?: Date | null; messages: LegacyMessage[] };

const dryRun = process.argv.includes("--dry-run");
const user = process.argv.find((a) => a.startsWith("--user="))?.slice("--user=".length);
if (user !== undefined && !user.trim()) throw new Error("--user needs a userId");
const scope = user ? { userId: user } : {};
const HAS_LEGACY = { ...scope, "messages.0": { $exists: true } };

async function citationsFor(userId: string, noteIds: Id[] | null | undefined) {
  if (!noteIds?.length) return [];
  const notes = await Note.find({ _id: { $in: noteIds }, userId }).select("title").lean();
  const titles = new Map(notes.map((n) => [String(n._id), n.title]));
  return [...new Set(noteIds.map(String))]
    .filter((id) => titles.has(id))
    .map((id, i) => ({ id: `S${i + 1}`, noteId: id, sourceName: titles.get(id)!, locLabel: "", snippet: "", score: 0 }));
}

async function main(): Promise<void> {
  await connectDB();
  try {
    if (user) console.log(`scope: userId ${user}`);
    const conversations = await Conversation.countDocuments(scope);
    const withLegacy = await Conversation.countDocuments(HAS_LEGACY);
    const [{ legacyMessages = 0 } = {}] = await Conversation.aggregate<{ legacyMessages: number }>([
      { $match: HAS_LEGACY },
      { $group: { _id: null, legacyMessages: { $sum: { $size: "$messages" } } } },
    ]);
    const alreadyMigrated = await ChatMessage.collection.countDocuments({ ...scope, legacyIndex: { $exists: true } });
    console.log(`conversations:                    ${conversations}`);
    console.log(`  with legacy embedded messages:  ${withLegacy}`);
    console.log(`legacy embedded messages:         ${legacyMessages}`);
    console.log(`  already migrated:               ${alreadyMigrated}`);
    console.log(`  still to migrate:               ${Math.max(0, legacyMessages - alreadyMigrated)}`);
    if (dryRun) {
      console.log("\n--dry-run: nothing written.");
      return;
    }

    let inserted = 0;
    let existing = 0;
    const cursor = Conversation.find(HAS_LEGACY).select("_id userId createdAt messages").lean<LegacyConversation>().cursor();
    for await (const conv of cursor as AsyncIterable<LegacyConversation>) {
      const base = conv.createdAt ? new Date(conv.createdAt).getTime() : Date.now();
      for (const [i, m] of conv.messages.entries()) {
        const createdAt = m.createdAt ? new Date(m.createdAt) : new Date(base + i);
        const doc = {
          conversationId: conv._id,
          userId: conv.userId,
          legacyIndex: i,
          role: m.role,
          parts: [{ type: "text", text: m.content ?? "" }],
          citations: m.role === "assistant" ? await citationsFor(conv.userId, m.sourceNoteIds) : [],
          truncated: false,
          createdAt,
          updatedAt: createdAt,
        };
        // Raw driver write: keeps legacyIndex (not in the schema) and the empty legacy snippet/locLabel.
        const res = await ChatMessage.collection.updateOne(
          { conversationId: conv._id, userId: conv.userId, legacyIndex: i },
          { $setOnInsert: doc },
          { upsert: true },
        );
        if (res.upsertedCount) inserted++;
        else existing++;
      }
    }
    console.log(`\nmigrated: ${inserted} inserted, ${existing} already present.`);
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
