import { describe, it, expect, vi, beforeEach } from "vitest";
import { Types } from "mongoose";

/** A chainable, awaitable mongoose query stand-in that resolves to `result`. */
function query<T>(result: T) {
  const q = {
    sort: vi.fn(() => q),
    limit: vi.fn(() => q),
    select: vi.fn(() => q),
    lean: vi.fn(() => Promise.resolve(result)),
  };
  return q;
}

const convFindOne = vi.fn();
const convCreate = vi.fn();
const convUpdateOne = vi.fn();
vi.mock("@/models/conversation.model", () => ({
  Conversation: {
    findOne: (...a: unknown[]) => convFindOne(...a),
    create: (...a: unknown[]) => convCreate(...a),
    updateOne: (...a: unknown[]) => convUpdateOne(...a),
  },
}));

const msgFind = vi.fn();
const msgFindOne = vi.fn();
const msgCreate = vi.fn();
vi.mock("@/models/chat-message.model", () => ({
  ChatMessage: {
    find: (...a: unknown[]) => msgFind(...a),
    findOne: (...a: unknown[]) => msgFindOne(...a),
    create: (...a: unknown[]) => msgCreate(...a),
  },
}));

const noteFind = vi.fn();
vi.mock("@/models/note.model", () => ({
  Note: { find: (...a: unknown[]) => noteFind(...a) },
}));

import {
  ConversationNotFoundError,
  revalidateCitations,
  conversationTitle,
  getOrCreateConversation,
  setConversationNoteIds,
  loadHistory,
  saveUserMessage,
  saveAssistantMessage,
  lastCitations,
} from "./persistence";
import type { Citation } from "@/lib/rag/types";

const USER = "user_123";
const CONV = "507f1f77bcf86cd799439011";
const CITE: Citation = {
  id: "S1",
  noteId: "507f1f77bcf86cd799439012",
  sourceName: "Biology",
  locLabel: "p. 4",
  snippet: "Mitosis is cell division.",
  score: 0.9,
};

beforeEach(() => {
  vi.clearAllMocks();
  convUpdateOne.mockResolvedValue({ acknowledged: true });
  msgCreate.mockResolvedValue({});
});

describe("conversationTitle", () => {
  it("keeps short text, collapsing whitespace", () => {
    expect(conversationTitle("  What   is\nmitosis? ")).toBe("What is mitosis?");
  });

  it("cuts long text to about 60 chars at a word boundary with an ellipsis", () => {
    const title = conversationTitle("word ".repeat(40));
    expect(title.length).toBeLessThanOrEqual(60);
    expect(title.endsWith("\u2026")).toBe(true);
    expect(title).not.toMatch(/ \u2026$/);
  });

  it("falls back to a default for empty text", () => {
    expect(conversationTitle("   ")).toBe("New conversation");
  });
});

describe("getOrCreateConversation", () => {
  it("loads an existing conversation filtered by id AND userId", async () => {
    const doc = { _id: new Types.ObjectId(CONV), userId: USER, title: "T", noteIds: [] };
    convFindOne.mockReturnValue(query(doc));
    const conv = await getOrCreateConversation(USER, CONV, "hi");
    expect(convFindOne).toHaveBeenCalledWith({ _id: CONV, userId: USER });
    expect(conv).toBe(doc);
    expect(convCreate).not.toHaveBeenCalled();
  });

  it("throws ConversationNotFoundError for a foreign or missing id (never creates)", async () => {
    convFindOne.mockReturnValue(query(null));
    await expect(getOrCreateConversation(USER, CONV, "hi")).rejects.toBeInstanceOf(ConversationNotFoundError);
    expect(convCreate).not.toHaveBeenCalled();
  });

  it("creates a conversation for the user titled from the first message", async () => {
    const created = { _id: new Types.ObjectId(CONV), userId: USER, title: "What is mitosis?" };
    convCreate.mockResolvedValue({ toObject: () => created });
    const conv = await getOrCreateConversation(USER, undefined, "What is mitosis?");
    expect(convCreate).toHaveBeenCalledWith({ userId: USER, title: "What is mitosis?" });
    expect(conv).toEqual(created);
  });
});

describe("setConversationNoteIds", () => {
  it("updates the scope with a userId filter", async () => {
    await setConversationNoteIds(CONV, USER, [CITE.noteId]);
    const [filter, update] = convUpdateOne.mock.calls[0];
    expect(filter).toEqual({ _id: CONV, userId: USER });
    expect(update.$set.noteIds.map(String)).toEqual([CITE.noteId]);
  });
});

describe("loadHistory", () => {
  it("returns the last N rows oldest-first as UI messages, filtered by userId", async () => {
    const t = (n: number) => new Date(2026, 0, 1, 0, 0, n);
    // Mongo returns newest-first (sort -1); loadHistory must reverse.
    const rows = [
      {
        _id: new Types.ObjectId(),
        role: "assistant",
        parts: [{ type: "text", text: "Mitosis is cell division [S1]." }],
        citations: [CITE],
        model: "qwen-3.8-27b",
        truncated: true,
        createdAt: t(2),
      },
      { _id: new Types.ObjectId(), role: "user", parts: [{ type: "text", text: "What is mitosis?" }], citations: [], createdAt: t(1) },
    ];
    const q = query(rows);
    msgFind.mockReturnValue(q);

    const history = await loadHistory(CONV, USER, 20);

    expect(msgFind).toHaveBeenCalledWith({ conversationId: CONV, userId: USER });
    expect(q.sort).toHaveBeenCalledWith({ createdAt: -1, _id: -1 });
    expect(q.limit).toHaveBeenCalledWith(20);
    expect(history.map((m) => m.role)).toEqual(["user", "assistant"]);
    expect(history[0]).toEqual({ id: String(rows[1]._id), role: "user", parts: [{ type: "text", text: "What is mitosis?" }] });
    expect(history[1].parts).toEqual([
      { type: "data-citations", data: [CITE] },
      { type: "text", text: "Mitosis is cell division [S1]." },
    ]);
    expect(history[1].metadata).toEqual({ model: "qwen-3.8-27b", truncated: true });
    expect(convFindOne).not.toHaveBeenCalled();
  });

  it("keeps a citation's chunkId and page range; citations without them load without those keys", async () => {
    const pdfCite = { ...CITE, chunkId: "507f1f77bcf86cd799439099", page: { start: 3, end: 4 } };
    const rows = [
      { _id: new Types.ObjectId(), role: "assistant", parts: [{ type: "text", text: "A [S1] [S2]." }], citations: [pdfCite, { ...CITE, id: "S2" }], createdAt: new Date() },
    ];
    msgFind.mockReturnValue(query(rows));
    const [msg] = await loadHistory(CONV, USER, 20);
    const part = msg.parts.find((p) => p.type === "data-citations") as { data: Citation[] };
    expect(part.data[0]).toEqual(pdfCite);
    expect(part.data[1]).not.toHaveProperty("chunkId");
    expect(part.data[1]).not.toHaveProperty("page");
  });

  it("maps legacy embedded messages on the fly when there are no ChatMessage rows", async () => {
    msgFind.mockReturnValue(query([]));
    const legacy = {
      messages: [
        { _id: new Types.ObjectId(), role: "user", content: "old q1" },
        { _id: new Types.ObjectId(), role: "assistant", content: "old a1" },
        { _id: new Types.ObjectId(), role: "user", content: "old q2" },
      ],
    };
    const cq = query(legacy);
    convFindOne.mockReturnValue(cq);

    const history = await loadHistory(CONV, USER, 2);

    expect(convFindOne).toHaveBeenCalledWith({ _id: CONV, userId: USER });
    expect(cq.select).toHaveBeenCalledWith("messages");
    expect(history).toEqual([
      { id: String(legacy.messages[1]._id), role: "assistant", parts: [{ type: "text", text: "old a1" }] },
      { id: String(legacy.messages[2]._id), role: "user", parts: [{ type: "text", text: "old q2" }] },
    ]);
  });

  it("returns [] for a conversation with neither rows nor legacy messages", async () => {
    msgFind.mockReturnValue(query([]));
    convFindOne.mockReturnValue(query(null));
    expect(await loadHistory(CONV, USER)).toEqual([]);
  });
});

describe("saveUserMessage", () => {
  it("stores only the text parts with conversationId and userId", async () => {
    await saveUserMessage({
      conversationId: CONV,
      userId: USER,
      message: { id: "u1", role: "user", parts: [{ type: "text", text: "What is mitosis?" }] },
    });
    expect(msgCreate).toHaveBeenCalledWith({
      conversationId: CONV,
      userId: USER,
      role: "user",
      parts: [{ type: "text", text: "What is mitosis?" }],
    });
  });
});

describe("saveAssistantMessage", () => {
  it("stores text parts (dropping reasoning/data parts), citations, model, truncated; bumps the conversation", async () => {
    await saveAssistantMessage({
      conversationId: CONV,
      userId: USER,
      message: {
        id: "a1",
        role: "assistant",
        parts: [
          { type: "data-conversation", data: { conversationId: CONV, title: "T" } },
          { type: "data-citations", data: [CITE] },
          { type: "step-start" },
          { type: "reasoning", text: "hmm", state: "done" },
          { type: "text", text: "Mitosis is cell division [S1].", state: "done" },
        ],
      },
      citations: [CITE],
      model: "gpt-oss-120b",
      truncated: true,
    });
    expect(msgCreate).toHaveBeenCalledWith({
      conversationId: CONV,
      userId: USER,
      role: "assistant",
      parts: [{ type: "text", text: "Mitosis is cell division [S1]." }],
      citations: [CITE],
      model: "gpt-oss-120b",
      truncated: true,
    });
    const [filter, update] = convUpdateOne.mock.calls[0];
    expect(filter).toEqual({ _id: CONV, userId: USER });
    expect(update.$set.lastModel).toBe("gpt-oss-120b");
    expect(update.$set.updatedAt).toBeInstanceOf(Date);
  });
});

describe("lastCitations", () => {
  it("returns the newest assistant message's citations, filtered by userId", async () => {
    const q = query({ citations: [{ ...CITE }] });
    msgFindOne.mockReturnValue(q);
    const cites = await lastCitations(CONV, USER);
    expect(msgFindOne).toHaveBeenCalledWith({ conversationId: CONV, userId: USER, role: "assistant" });
    expect(q.sort).toHaveBeenCalledWith({ createdAt: -1, _id: -1 });
    expect(cites).toEqual([CITE]);
  });

  it("returns [] when there is no assistant message", async () => {
    msgFindOne.mockReturnValue(query(null));
    expect(await lastCitations(CONV, USER)).toEqual([]);
  });
});

describe("revalidateCitations", () => {
  const N1 = "507f1f77bcf86cd799439021";
  const N2 = "507f1f77bcf86cd799439022";
  const N3 = "507f1f77bcf86cd799439023";
  const cite = (id: string, noteId: string): Citation => ({ ...CITE, id, noteId, snippet: `snippet ${id}` });

  it("drops citations whose note was deleted (or is not ready / not the user's) and renumbers S1..Sn", async () => {
    // N2 no longer exists as a ready note of this user.
    const q = query([{ _id: new Types.ObjectId(N1) }, { _id: new Types.ObjectId(N3) }]);
    noteFind.mockReturnValue(q);

    const out = await revalidateCitations(USER, [cite("S1", N1), cite("S2", N2), cite("S3", N3)], []);

    const [filter] = noteFind.mock.calls[0];
    expect(filter.userId).toBe(USER);
    expect(filter.status).toBe("ready");
    expect(filter._id.$in.map(String).sort()).toEqual([N1, N2, N3]);
    expect(q.select).toHaveBeenCalledWith("_id");
    expect(out).toEqual([
      { ...cite("S1", N1), id: "S1" },
      { ...cite("S3", N3), id: "S2" },
    ]);
  });

  it("drops citations outside an active note scope", async () => {
    noteFind.mockReturnValue(query([{ _id: new Types.ObjectId(N1) }, { _id: new Types.ObjectId(N2) }]));
    const out = await revalidateCitations(USER, [cite("S1", N1), cite("S2", N2)], [N2]);
    expect(out).toEqual([{ ...cite("S2", N2), id: "S1" }]);
  });

  it("returns [] without querying when there is nothing to check", async () => {
    expect(await revalidateCitations(USER, [], [])).toEqual([]);
    expect(noteFind).not.toHaveBeenCalled();
  });

  it("returns [] when no cited note survives", async () => {
    noteFind.mockReturnValue(query([]));
    expect(await revalidateCitations(USER, [cite("S1", N1)], [])).toEqual([]);
  });

  // Migrated legacy citations carry snippet "": reused, they ground nothing (the context block would be a
  // bare "[S1] (Title)" while the model is told it has hits) and the reply's save was rejected.
  it("drops citations with an empty or whitespace-only snippet and renumbers the rest", async () => {
    noteFind.mockReturnValue(query([N1, N2, N3].map((id) => ({ _id: new Types.ObjectId(id) }))));
    const out = await revalidateCitations(
      USER,
      [{ ...cite("S1", N1), snippet: "" }, cite("S2", N2), { ...cite("S3", N3), snippet: "  \n " }],
      [],
    );
    expect(out).toEqual([{ ...cite("S2", N2), id: "S1" }]);
  });

  it("returns [] without querying when every snippet is empty", async () => {
    expect(await revalidateCitations(USER, [{ ...cite("S1", N1), snippet: "" }], [])).toEqual([]);
    expect(noteFind).not.toHaveBeenCalled();
  });
});
