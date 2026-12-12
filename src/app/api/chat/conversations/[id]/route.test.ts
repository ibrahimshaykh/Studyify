import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@clerk/nextjs/server", () => ({ auth: vi.fn() }));
vi.mock("@/lib/db", () => ({ connectDB: vi.fn().mockResolvedValue(undefined) }));

const findOneMock = vi.fn();
const deleteOneMock = vi.fn();
vi.mock("@/models/conversation.model", () => ({
  Conversation: {
    findOne: (...args: unknown[]) => findOneMock(...args),
    deleteOne: (...args: unknown[]) => deleteOneMock(...args),
  },
}));

const deleteManyMock = vi.fn();
vi.mock("@/models/chat-message.model", () => ({
  ChatMessage: { deleteMany: (...args: unknown[]) => deleteManyMock(...args) },
}));

vi.mock("@/lib/chat/persistence", () => ({ loadHistory: vi.fn() }));

import { auth } from "@clerk/nextjs/server";
import { loadHistory } from "@/lib/chat/persistence";
import { GET, DELETE } from "./route";

const ID = "507f1f77bcf86cd799439011";

function ctx(id: string) {
  return { params: Promise.resolve({ id }) };
}

/** findOne(...).select(...).lean() stand-in. */
function found(doc: unknown) {
  const q = { select: vi.fn(() => q), lean: vi.fn(() => Promise.resolve(doc)) };
  return q;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(auth).mockResolvedValue({ userId: "user_123" } as never);
  deleteManyMock.mockResolvedValue({ deletedCount: 2 });
  deleteOneMock.mockResolvedValue({ deletedCount: 1 });
});

describe("GET /api/chat/conversations/[id]", () => {
  it("returns 401 when unauthenticated", async () => {
    vi.mocked(auth).mockResolvedValue({ userId: null } as never);
    const res = await GET(new Request("http://localhost"), ctx(ID));
    expect(res.status).toBe(401);
  });

  it("returns 400 for a malformed id", async () => {
    const res = await GET(new Request("http://localhost/api/chat/conversations/bad"), ctx("bad"));
    expect(res.status).toBe(400);
  });

  it("returns 404 (never 403) when missing or owned by another user, filtering by userId", async () => {
    findOneMock.mockReturnValue(found(null));
    const res = await GET(new Request("http://localhost"), ctx(ID));
    expect(res.status).toBe(404);
    expect(findOneMock).toHaveBeenCalledWith({ _id: ID, userId: "user_123" });
    expect(loadHistory).not.toHaveBeenCalled();
  });

  it("returns { conversation, messages } with messages from loadHistory (limit 200), without legacy embedded messages", async () => {
    const q = found({ _id: ID, userId: "user_123", title: "Chat 1" });
    findOneMock.mockReturnValue(q);
    const messages = [{ id: "m1", role: "user", parts: [{ type: "text", text: "hi" }] }];
    vi.mocked(loadHistory).mockResolvedValue(messages as never);

    const res = await GET(new Request("http://localhost"), ctx(ID));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(q.select).toHaveBeenCalledWith("-messages");
    expect(loadHistory).toHaveBeenCalledWith(ID, "user_123", 200);
    expect(json.conversation.title).toBe("Chat 1");
    expect(json.messages).toEqual(messages);
  });
});

describe("DELETE /api/chat/conversations/[id]", () => {
  it("returns 404 (never 403) when owned by another user, deleting nothing", async () => {
    findOneMock.mockReturnValue(found(null));
    const res = await DELETE(new Request("http://localhost", { method: "DELETE" }), ctx(ID));
    expect(res.status).toBe(404);
    expect(findOneMock).toHaveBeenCalledWith({ _id: ID, userId: "user_123" });
    expect(deleteManyMock).not.toHaveBeenCalled();
    expect(deleteOneMock).not.toHaveBeenCalled();
  });

  it("deletes the conversation and its ChatMessages, both filtered by userId", async () => {
    findOneMock.mockReturnValue(found({ _id: ID, userId: "user_123" }));
    const res = await DELETE(new Request("http://localhost", { method: "DELETE" }), ctx(ID));
    expect(res.status).toBe(200);
    expect(deleteManyMock).toHaveBeenCalledWith({ conversationId: ID, userId: "user_123" });
    expect(deleteOneMock).toHaveBeenCalledWith({ _id: ID, userId: "user_123" });
  });
});
