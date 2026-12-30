// Chat persistence (spec 5.1 / 5.9). Every query filters by the Clerk userId.
// Callers must have connected to MongoDB (connectDB()).
import { Types } from "mongoose";
import { Conversation } from "@/models/conversation.model";
import { ChatMessage } from "@/models/chat-message.model";
import { Note } from "@/models/note.model";
import { resolveModelId } from "@/lib/ai/models";
import type { Citation } from "@/lib/rag/types";
import type { UIMessage } from "ai";
import type { StudyifyMessageMetadata, StudyifyUIMessage } from "./ui-message";

/** A missing conversation and one owned by someone else look the same: both are a 404. */
export class ConversationNotFoundError extends Error {
  constructor() {
    super("Conversation not found.");
    this.name = "ConversationNotFoundError";
  }
}

export type ConversationRecord = {
  _id: Types.ObjectId;
  userId: string;
  title: string;
  lastModel?: string | null;
  noteIds?: Types.ObjectId[] | null;
};

const DEFAULT_TITLE = "New conversation";
const TITLE_MAX = 60;

/** First ~60 chars of the message, whitespace collapsed, cut at a word boundary with "\u2026". */
export function conversationTitle(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (!flat) return DEFAULT_TITLE;
  if (flat.length <= TITLE_MAX) return flat;
  const room = TITLE_MAX - 1; // leave space for the ellipsis
  const space = flat.lastIndexOf(" ", room);
  const cut = space > 0 ? flat.slice(0, space) : flat.slice(0, room);
  return cut.trimEnd() + "\u2026";
}

/** Loads the caller's conversation, or creates one when `conversationId` is undefined. */
export async function getOrCreateConversation(
  userId: string,
  conversationId: string | undefined,
  firstText: string,
): Promise<ConversationRecord> {
  if (conversationId) {
    const found = await Conversation.findOne({ _id: conversationId, userId })
      .select("userId title lastModel noteIds")
      .lean<ConversationRecord>();
    if (!found) throw new ConversationNotFoundError();
    return found;
  }
  const created = await Conversation.create({ userId, title: conversationTitle(firstText) });
  return created.toObject() as unknown as ConversationRecord;
}

/** Sets the conversation's note scope ([] = all notes). */
export async function setConversationNoteIds(conversationId: string, userId: string, noteIds: string[]): Promise<void> {
  await Conversation.updateOne(
    { _id: conversationId, userId },
    { $set: { noteIds: noteIds.map((id) => new Types.ObjectId(id)) } },
  );
}

type TextPart = { type: "text"; text: string };

function textParts(parts: ReadonlyArray<unknown>): TextPart[] {
  return parts
    .filter((p): p is TextPart => {
      const part = p as { type?: unknown; text?: unknown } | null;
      return part?.type === "text" && typeof part.text === "string";
    })
    .map((p) => ({ type: "text", text: p.text }));
}

function cleanCitation(c: Citation): Citation {
  const out: Citation = {
    id: c.id,
    noteId: String(c.noteId),
    sourceName: c.sourceName,
    locLabel: c.locLabel,
    snippet: c.snippet,
    score: c.score,
  };
  if (c.sourceUrl) out.sourceUrl = c.sourceUrl;
  if (c.chunkId) out.chunkId = String(c.chunkId);
  if (c.page && typeof c.page.start === "number") out.page = { start: c.page.start, end: c.page.end ?? c.page.start };
  return out;
}

type MessageRow = {
  _id: Types.ObjectId;
  role: "user" | "assistant";
  parts?: unknown[] | null;
  citations?: Citation[] | null;
  model?: string | null;
  truncated?: boolean | null;
};

function rowToUIMessage(row: MessageRow): StudyifyUIMessage {
  const id = String(row._id);
  const text = textParts(row.parts ?? []);
  if (row.role === "user") return { id, role: "user", parts: text };

  const citations = (row.citations ?? []).map(cleanCitation);
  const metadata: StudyifyMessageMetadata = {};
  const model = resolveModelId(row.model);
  if (model) metadata.model = model;
  if (row.truncated) metadata.truncated = true;
  return {
    id,
    role: "assistant",
    parts: [...(citations.length ? [{ type: "data-citations" as const, data: citations }] : []), ...text],
    ...(Object.keys(metadata).length ? { metadata } : {}),
  };
}

type LegacyConversation = { messages?: { _id?: Types.ObjectId; role: "user" | "assistant"; content: string }[] };

/** The last `limit` messages, oldest first. Falls back to legacy embedded messages when there are no rows. */
export async function loadHistory(conversationId: string, userId: string, limit = 20): Promise<StudyifyUIMessage[]> {
  const rows = await ChatMessage.find({ conversationId, userId })
    .sort({ createdAt: -1, _id: -1 })
    .limit(limit)
    .lean<MessageRow[]>();
  if (rows.length > 0) return [...rows].reverse().map(rowToUIMessage);

  const legacy = await Conversation.findOne({ _id: conversationId, userId })
    .select("messages")
    .lean<LegacyConversation>();
  const messages = legacy?.messages ?? [];
  const start = Math.max(0, messages.length - limit);
  return messages.slice(start).map((m, i) => ({
    id: m._id ? String(m._id) : `legacy-${start + i}`,
    role: m.role,
    parts: [{ type: "text", text: m.content }],
  }));
}

export async function saveUserMessage(input: {
  conversationId: string;
  userId: string;
  message: UIMessage;
}): Promise<void> {
  await ChatMessage.create({
    conversationId: input.conversationId,
    userId: input.userId,
    role: "user",
    parts: textParts(input.message.parts),
  });
}

/** Stores the reply's text parts (reasoning/data parts dropped) and bumps the conversation. */
export async function saveAssistantMessage(input: {
  conversationId: string;
  userId: string;
  message: StudyifyUIMessage;
  citations: Citation[];
  model: string;
  truncated: boolean;
}): Promise<void> {
  const { conversationId, userId, model } = input;
  await ChatMessage.create({
    conversationId,
    userId,
    role: "assistant",
    parts: textParts(input.message.parts),
    citations: input.citations.map(cleanCitation),
    model,
    truncated: input.truncated,
  });
  await Conversation.updateOne({ _id: conversationId, userId }, { $set: { lastModel: model, updatedAt: new Date() } });
}

/** Citations of the newest assistant message in the conversation ([] when none). */
export async function lastCitations(conversationId: string, userId: string): Promise<Citation[]> {
  const row = await ChatMessage.findOne({ conversationId, userId, role: "assistant" })
    .sort({ createdAt: -1, _id: -1 })
    .select("citations")
    .lean<{ citations?: Citation[] | null }>();
  return (row?.citations ?? []).map(cleanCitation);
}

const OBJECT_ID = /^[0-9a-f]{24}$/i;

/**
 * Re-checks reused citations before they ground a new answer (spec 6: a deleted note is no longer cited).
 * Keeps those whose note still exists as a ready note of this user and, when `scopeNoteIds` is non-empty,
 * lies inside that scope; survivors are renumbered S1..Sn in their original order. A citation without
 * snippet text (migrated legacy rows store "") is dropped: the snippet is its only grounding text here.
 */
export async function revalidateCitations(
  userId: string,
  citations: Citation[],
  scopeNoteIds: string[] = [],
): Promise<Citation[]> {
  const scope = new Set(scopeNoteIds.map((id) => id.toLowerCase()));
  const candidates = citations.filter((c) => {
    const id = String(c.noteId).toLowerCase();
    return OBJECT_ID.test(id) && (scope.size === 0 || scope.has(id)) && Boolean(c.snippet?.trim());
  });
  if (candidates.length === 0) return [];

  const ids = [...new Set(candidates.map((c) => String(c.noteId).toLowerCase()))];
  const live = await Note.find({ _id: { $in: ids.map((id) => new Types.ObjectId(id)) }, userId, status: "ready" })
    .select("_id")
    .lean<{ _id: Types.ObjectId }[]>();
  const liveIds = new Set(live.map((n) => String(n._id).toLowerCase()));

  return candidates
    .filter((c) => liveIds.has(String(c.noteId).toLowerCase()))
    .map((c, i) => ({ ...cleanCitation(c), id: `S${i + 1}` }));
}
