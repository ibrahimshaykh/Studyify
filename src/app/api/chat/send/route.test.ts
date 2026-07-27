import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@clerk/nextjs/server", () => ({ auth: vi.fn() }));
vi.mock("@/lib/db", () => ({ connectDB: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/lib/rate-limit", () => ({
  chatRatelimit: { limit: vi.fn().mockResolvedValue({ success: true }) },
}));
vi.mock("@/lib/rag/retrieve", () => ({
  retrieve: vi.fn().mockResolvedValue([]),
  sourcesFromHits: vi.fn().mockResolvedValue([]),
  listNoteTitles: vi.fn().mockResolvedValue([]),
  getFullNotesContext: vi.fn().mockResolvedValue(null),
}));
vi.mock("@/lib/ai-providers", () => ({
  chatStream: vi.fn(async (_model, _messages, onChunk) => {
    onChunk("Hello");
    onChunk(" there");
    return "Hello there";
  }),
}));

const saveMock = vi.fn().mockResolvedValue(undefined);
const findByIdMock = vi.fn();
class FakeConversation {
  _id = "convo_1";
  userId = "user_123";
  title = "New conversation";
  lastModel = "llama-3.1-8b-instant";
  messages: { role: string; content: string }[] = [];
  save = saveMock;
  constructor(fields: Partial<FakeConversation> = {}) {
    Object.assign(this, fields);
  }
}
vi.mock("@/models/conversation.model", () => ({
  Conversation: Object.assign(
    function (this: unknown, fields: unknown) {
      return new FakeConversation(fields as never);
    },
    { findById: (...args: unknown[]) => findByIdMock(...args) }
  ),
}));

import { auth } from "@clerk/nextjs/server";
import { POST } from "./route";

async function readNdjson(res: Response) {
  const text = await res.text();
  return text
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

function makeRequest(body: unknown) {
  return new Request("http://localhost/api/chat/send", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

const VALID_CONVO_ID = "507f1f77bcf86cd799439011";

describe("POST /api/chat/send", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(auth).mockResolvedValue({ userId: "user_123" } as never);
  });

  it("returns 401 when unauthenticated", async () => {
    vi.mocked(auth).mockResolvedValue({ userId: null } as never);
    const res = await POST(makeRequest({ model: "llama-3.1-8b-instant", content: "hi" }));
    expect(res.status).toBe(401);
  });

  it("returns 400 for empty content", async () => {
    const res = await POST(makeRequest({ model: "llama-3.1-8b-instant", content: "   " }));
    expect(res.status).toBe(400);
  });

  it("returns 429 when rate limited", async () => {
    const { chatRatelimit } = await import("@/lib/rate-limit");
    vi.mocked(chatRatelimit.limit).mockResolvedValueOnce({ success: false } as never);
    const res = await POST(makeRequest({ model: "llama-3.1-8b-instant", content: "hi" }));
    expect(res.status).toBe(429);
  });

  it("streams start, delta, and done events, and persists the reply", async () => {
    const res = await POST(makeRequest({ model: "llama-3.1-8b-instant", content: "hi" }));
    expect(res.status).toBe(200);
    const events = await readNdjson(res);

    expect(events[0].type).toBe("start");
    expect(events.some((e) => e.type === "delta" && e.text === "Hello")).toBe(true);
    expect(events.some((e) => e.type === "delta" && e.text === " there")).toBe(true);
    expect(events[events.length - 1].type).toBe("done");
    expect(saveMock).toHaveBeenCalled();
  });

  it("returns 400 for a malformed conversationId, before any DB call", async () => {
    const res = await POST(
      makeRequest({ conversationId: "not-a-valid-id", model: "llama-3.1-8b-instant", content: "hi" })
    );
    expect(res.status).toBe(400);
    expect(findByIdMock).not.toHaveBeenCalled();
  });

  it("returns 404 when conversationId is well-formed but no conversation exists", async () => {
    findByIdMock.mockResolvedValueOnce(null);
    const res = await POST(
      makeRequest({ conversationId: VALID_CONVO_ID, model: "llama-3.1-8b-instant", content: "hi" })
    );
    expect(res.status).toBe(404);
  });

  it("returns 403 when the conversation belongs to a different user", async () => {
    findByIdMock.mockResolvedValueOnce(
      new FakeConversation({ _id: VALID_CONVO_ID, userId: "someone_else" })
    );
    const res = await POST(
      makeRequest({ conversationId: VALID_CONVO_ID, model: "llama-3.1-8b-instant", content: "hi" })
    );
    expect(res.status).toBe(403);
  });

  it("hands the model full note contents (and skips similarity search) when the corpus fits", async () => {
    const { getFullNotesContext, retrieve } = await import("@/lib/rag/retrieve");
    const { chatStream } = await import("@/lib/ai-providers");
    vi.mocked(getFullNotesContext).mockResolvedValueOnce([
      { noteId: "n1", title: "1.pdf", text: "Page 1 content. Page 2 content." },
    ]);

    const res = await POST(
      makeRequest({ model: "llama-3.1-8b-instant", content: "read me page 1 of my notes" })
    );
    const events = await readNdjson(res);

    expect(events[0].sources).toEqual([{ noteId: "n1", noteName: "1.pdf" }]);
    const [, , , , options] = vi.mocked(chatStream).mock.calls[0];
    expect((options as { system?: string }).system).toContain("Page 1 content. Page 2 content.");
    expect(retrieve).not.toHaveBeenCalled();
  });

  it("still gives the model the note title list when nothing matched but notes exist", async () => {
    const { listNoteTitles } = await import("@/lib/rag/retrieve");
    const { chatStream } = await import("@/lib/ai-providers");
    vi.mocked(listNoteTitles).mockResolvedValueOnce([{ noteId: "n1", title: "Biology Lecture 1" }]);

    const res = await POST(makeRequest({ model: "llama-3.1-8b-instant", content: "what have I uploaded?" }));
    const events = await readNdjson(res);

    expect(events[0].type).toBe("start");
    const [, , , , options] = vi.mocked(chatStream).mock.calls[0];
    expect((options as { system?: string }).system).toContain("Biology Lecture 1");
  });

  it("sends no system prompt when the user has no notes at all", async () => {
    const { chatStream } = await import("@/lib/ai-providers");

    const res = await POST(makeRequest({ model: "llama-3.1-8b-instant", content: "hi" }));
    await readNdjson(res);

    const [, , , , options] = vi.mocked(chatStream).mock.calls[0];
    expect((options as { system?: string }).system).toBeUndefined();
  });

  it("degrades gracefully when RAG retrieval fails, still completing with done", async () => {
    const { retrieve } = await import("@/lib/rag/retrieve");
    vi.mocked(retrieve).mockRejectedValueOnce(new Error("vector search down"));

    const res = await POST(makeRequest({ model: "llama-3.1-8b-instant", content: "hi" }));
    expect(res.status).toBe(200);
    const events = await readNdjson(res);
    expect(events[events.length - 1].type).toBe("done");
  });

  it("sends an error event and does not save when chatStream throws", async () => {
    const { chatStream } = await import("@/lib/ai-providers");
    vi.mocked(chatStream).mockRejectedValueOnce(new Error("provider exploded"));

    const res = await POST(makeRequest({ model: "llama-3.1-8b-instant", content: "hi" }));
    expect(res.status).toBe(200);
    const events = await readNdjson(res);
    expect(events[events.length - 1].type).toBe("error");
    expect(saveMock).not.toHaveBeenCalled();
  });

  it("sends an error event and does not save when chatStream resolves with an empty string", async () => {
    const { chatStream } = await import("@/lib/ai-providers");
    vi.mocked(chatStream).mockResolvedValueOnce("");

    const res = await POST(makeRequest({ model: "llama-3.1-8b-instant", content: "hi" }));
    expect(res.status).toBe(200);
    const events = await readNdjson(res);
    expect(events[events.length - 1].type).toBe("error");
    expect(events.some((e) => e.type === "done")).toBe(false);
    expect(saveMock).not.toHaveBeenCalled();
  });
});
