import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@clerk/nextjs/server", () => ({ auth: vi.fn() }));
vi.mock("@/lib/db", () => ({ connectDB: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/lib/rate-limit", () => ({
  chatRatelimit: { limit: vi.fn().mockResolvedValue({ success: true }) },
}));
vi.mock("@/lib/rag/retrieve", () => ({
  retrieve: vi.fn().mockResolvedValue([]),
  sourcesFromHits: vi.fn().mockResolvedValue([]),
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
  model = "llama-3.1-8b-instant";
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
});
