// Chat persistence (spec 5.1 / 5.9). Every query filters by the Clerk userId.
// Callers must have connected to MongoDB (connectDB()).
import { Types } from "mongoose";
import { Conversation } from "@/models/conversation.model";
import { ChatMessage } from "@/models/chat-message.model";
import { isModelId } from "@/lib/ai/models";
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
  if (row.model && isModelId(row.model)) metadata.model = row.model;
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
