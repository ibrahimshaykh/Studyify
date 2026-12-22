// One-time migration (spec 5.13): copies the legacy embedded `Conversation.messages` into ChatMessage rows.
//
//   npm run rag:migrate-conversations -- --dry-run    counts only, writes nothing
//   npm run rag:migrate-conversations                 preview: prints what it would copy, writes nothing
//   npm run rag:migrate-conversations -- --yes        migrate (a rollout step, run after deploy)
//   ... --user=<userId>                               only that student's conversations
//
// The target database and host are printed first. Idempotent by (conversationId, legacy index): each row
// is upserted with $setOnInsert on { conversationId, userId, legacyIndex }, so re-runs and partial runs
// never duplicate. Rows keep the legacy message's createdAt, so they sort before anything sent with the
// new chat. Text becomes one text part; an assistant message's old sourceNoteIds become citations
// (locLabel "", empty snippet) for the notes the user still has. The embedded messages are left in place.
// Decision logic: scripts/lib/migrate-conversations-core.ts.
import { loadEnvLocal } from "./lib/env-local.ts";
import { parseRolloutFlags } from "./lib/rollout.ts";
import { runMigrateConversations } from "./lib/migrate-conversations-core.ts";

loadEnvLocal();

const mongoose = (await import("mongoose")).default; // CommonJS: no detectable named exports
const { connectDB } = await import("@/lib/db");
const { Conversation } = await import("@/models/conversation.model");
const { ChatMessage } = await import("@/models/chat-message.model");
const { Note } = await import("@/models/note.model");

type Id = InstanceType<typeof mongoose.Types.ObjectId>;
type LegacyMessage = { role: "user" | "assistant"; content?: string | null; sourceNoteIds?: Id[] | null; createdAt?: Date | null };
type LegacyConversation = { _id: Id; userId: string; createdAt?: Date | null; messages: LegacyMessage[] };

async function citationsFor(userId: string, noteIds: Id[] | null | undefined) {
  if (!noteIds?.length) return [];
  const notes = await Note.find({ _id: { $in: noteIds }, userId }).select("title").lean();
  const titles = new Map(notes.map((n) => [String(n._id), n.title]));
  return [...new Set(noteIds.map(String))]
    .filter((id) => titles.has(id))
    .map((id, i) => ({ id: `S${i + 1}`, noteId: id, sourceName: titles.get(id)!, locLabel: "", snippet: "", score: 0 }));
}

async function migrate(hasLegacy: Record<string, unknown>): Promise<{ inserted: number; existing: number }> {
  let inserted = 0;
  let existing = 0;
  const cursor = Conversation.find(hasLegacy).select("_id userId createdAt messages").lean<LegacyConversation>().cursor();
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
  return { inserted, existing };
}

async function main(): Promise<number> {
  const flags = parseRolloutFlags(process.argv.slice(2));
  await connectDB();
  try {
    const scope = flags.user ? { userId: flags.user } : {};
    const hasLegacy = { ...scope, "messages.0": { $exists: true } };
    return await runMigrateConversations(flags, {
      target: { name: mongoose.connection.name, host: mongoose.connection.host },
      summary: async () => {
        const [{ legacyMessages = 0 } = {}] = await Conversation.aggregate<{ legacyMessages: number }>([
          { $match: hasLegacy },
          { $group: { _id: null, legacyMessages: { $sum: { $size: "$messages" } } } },
        ]);
        return {
          conversations: await Conversation.countDocuments(scope),
          withLegacy: await Conversation.countDocuments(hasLegacy),
          legacyMessages,
          alreadyMigrated: await ChatMessage.collection.countDocuments({ ...scope, legacyIndex: { $exists: true } }),
        };
      },
      migrate: () => migrate(hasLegacy),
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
