import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { Types } from "mongoose";
import { APICallError } from "ai";
import { MockLanguageModelV4, convertArrayToReadableStream } from "ai/test";
import type { LanguageModelV4CallOptions, LanguageModelV4StreamPart } from "@ai-sdk/provider";
import type { Citation } from "@/lib/rag/types";

vi.mock("@clerk/nextjs/server", () => ({ auth: vi.fn() }));
// after() needs a Next request scope; here it just records the callbacks the route keeps alive.
const afterCallbacks: (() => Promise<unknown> | unknown)[] = [];
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after: (cb: () => Promise<unknown> | unknown) => void afterCallbacks.push(cb),
}));
vi.mock("@/lib/db", () => ({ connectDB: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/lib/rate-limit", () => ({ chatRatelimit: { limit: vi.fn() } }));
vi.mock("@/lib/rag/router", () => ({ routeQuery: vi.fn() }));
vi.mock("@/lib/usage/usage", () => ({ getUsage: vi.fn(), reserveUsage: vi.fn(), usageMeter: vi.fn(), studentTimeZone: vi.fn() }));
vi.mock("@/lib/rag/retrieve", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/rag/retrieve")>();
  return { RetrievalUnavailableError: real.RetrievalUnavailableError, retrieveWithTexts: vi.fn(), listNoteTitles: vi.fn() };
});
vi.mock("@/lib/chat/persistence", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/chat/persistence")>();
  return {
    ConversationNotFoundError: real.ConversationNotFoundError,
    getOrCreateConversation: vi.fn(),
    setConversationNoteIds: vi.fn(),
    loadHistory: vi.fn(),
    saveUserMessage: vi.fn(),
    saveAssistantMessage: vi.fn(),
    lastCitations: vi.fn(),
    revalidateCitations: vi.fn(),
  };
});

import { auth } from "@clerk/nextjs/server";
import { chatRatelimit } from "@/lib/rate-limit";
import { routeQuery } from "@/lib/rag/router";
import { getUsage, reserveUsage, studentTimeZone, usageMeter } from "@/lib/usage/usage";
import type { ModelUsage, ReserveResult } from "@/lib/usage/types";
import { retrieveWithTexts, listNoteTitles, RetrievalUnavailableError } from "@/lib/rag/retrieve";
import {
  ConversationNotFoundError,
  getOrCreateConversation,
  setConversationNoteIds,
  loadHistory,
  saveUserMessage,
  saveAssistantMessage,
  lastCitations,
  revalidateCitations,
} from "@/lib/chat/persistence";
import { __setModelFactoryForTests } from "@/lib/ai/models";
import { toUserMessage } from "@/lib/ai-providers";
import { POST, maxDuration } from "./route";

const USER = "user_123";
const CONV = "507f1f77bcf86cd799439011";
const NOTE = "507f1f77bcf86cd799439012";
const NOTE2 = "507f1f77bcf86cd799439013";
const CITE: Citation = {
  id: "S1",
  noteId: NOTE,
  sourceName: "Biology",
  locLabel: "p. 4",
  snippet: "Mitosis is the division of a cell nucleus.",
  score: 0.9,
};

const RESET = "2026-12-15T19:00:00.000Z";
const fastUsage = (used: number, allowance = 50_000): ModelUsage => ({
  modelId: "qwen-3.8-27b",
  label: "Qwen (fast responses)",
  used,
  allowance,
  resetAt: RESET,
});
const deepUsage = (used: number, allowance = 25_000): ModelUsage => ({
  modelId: "gpt-oss-120b",
  label: "GPT (deeper analysis)",
  used,
  allowance,
  resetAt: RESET,
});

const USAGE = {
  inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 1, text: 1, reasoning: undefined },
};
const FINISH = { unified: "stop" as const, raw: undefined };
const DELTAS = ["Mitosis ", "is ", "cell division [S1]."];

const textParts = (deltas: string[]): LanguageModelV4StreamPart[] => [
  { type: "stream-start", warnings: [] },
  { type: "text-start", id: "t1" },
  ...deltas.map((delta) => ({ type: "text-delta" as const, id: "t1", delta })),
  { type: "text-end", id: "t1" },
  { type: "finish", finishReason: FINISH, usage: USAGE },
];

let model: MockLanguageModelV4;
let doStream: ReturnType<typeof vi.fn>;

function installModel(impl: (opts: LanguageModelV4CallOptions) => ReturnType<MockLanguageModelV4["doStream"]>) {
  doStream = vi.fn(impl);
  model = new MockLanguageModelV4({ doStream: doStream as unknown as MockLanguageModelV4["doStream"] });
  __setModelFactoryForTests(() => model);
}

function body(overrides: Record<string, unknown> = {}) {
  return {
    message: { id: "u1", role: "user", parts: [{ type: "text", text: "What is mitosis?" }] },
    model: "qwen-3.8-27b",
    ...overrides,
  };
}

function req(payload: unknown, init: { signal?: AbortSignal; raw?: string } = {}) {
  return new Request("http://localhost/api/chat", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: init.raw ?? JSON.stringify(payload),
    signal: init.signal,
  });
}

type Chunk = { type: string; [k: string]: unknown };

function parseSse(text: string): Chunk[] {
  return text
    .split("\n\n")
    .map((block) => block.trim())
    .filter((block) => block.startsWith("data: "))
    .map((block) => block.slice("data: ".length))
    .filter((data) => data !== "[DONE]")
    .map((data) => JSON.parse(data) as Chunk);
}

async function readAll(res: Response) {
  const text = await res.text();
  return { text, chunks: parseSse(text) };
}

/** The system instructions and the model messages the mock model received. */
function sentPrompt() {
  const prompt = (doStream.mock.calls[0][0] as LanguageModelV4CallOptions).prompt;
  const system = prompt.filter((m) => m.role === "system").map((m) => m.content as string).join("\n");
  const rest = prompt.filter((m) => m.role !== "system");
  return { system, rest };
}

function userTexts(rest: ReturnType<typeof sentPrompt>["rest"]): string[] {
  return rest
    .filter((m) => m.role === "user")
    .map((m) => (m.content as { type: string; text?: string }[]).map((p) => p.text ?? "").join(""));
}

beforeEach(() => {
  vi.clearAllMocks();
  process.env.GROQ_API_KEY = "test-groq";
  delete process.env.CLOUDFLARE_ACCOUNT_ID;
  delete process.env.CLOUDFLARE_API_TOKEN;
  delete process.env.GOOGLE_GENERATIVE_AI_API_KEY;
  vi.mocked(auth).mockResolvedValue({ userId: USER } as never);
  vi.mocked(chatRatelimit.limit).mockResolvedValue({ success: true } as never);
  vi.mocked(getOrCreateConversation).mockResolvedValue({
    _id: new Types.ObjectId(CONV),
    userId: USER,
    title: "What is mitosis?",
    noteIds: [],
  } as never);
  vi.mocked(loadHistory).mockResolvedValue([]);
  vi.mocked(saveUserMessage).mockResolvedValue(undefined);
  vi.mocked(saveAssistantMessage).mockResolvedValue(undefined);
  vi.mocked(setConversationNoteIds).mockResolvedValue(undefined);
  vi.mocked(lastCitations).mockResolvedValue([]);
  vi.mocked(revalidateCitations).mockImplementation(async (_userId, citations) => citations);
  vi.mocked(listNoteTitles).mockResolvedValue(["Biology"]);
  vi.mocked(routeQuery).mockResolvedValue({ intent: "search", query: "What is mitosis?" });
  vi.mocked(retrieveWithTexts).mockResolvedValue({ citations: [CITE], texts: new Map([["S1", "FULL CHUNK TEXT about mitosis"]]) });
  installModel(async () => ({ stream: convertArrayToReadableStream(textParts(DELTAS)) }));
  vi.mocked(studentTimeZone).mockImplementation(async (_userId, tz) => (typeof tz === "string" ? tz : "UTC"));
  vi.mocked(getUsage).mockResolvedValue([fastUsage(0), deepUsage(0)]);
  vi.mocked(reserveUsage).mockImplementation(async (_userId, modelId, estimate) => grantedLease(modelId, estimate));
  vi.mocked(usageMeter).mockImplementation((_userId, modelId, _tz, onCommit) => ({
    reserve: async (estimate) => grantedLease(modelId, estimate, onCommit),
  }));
});

/** The leases handed out this test, for assertions on how each reservation was settled. */
let leases: { modelId: string; estimate: number; commit: ReturnType<typeof vi.fn>; release: ReturnType<typeof vi.fn> }[] = [];
beforeEach(() => {
  leases = [];
});
/** A granted reservation whose commit reports `used` = the committed tokens (as if nothing was used before). */
function grantedLease(modelId: string, estimate: number, onCommit?: (u: ModelUsage) => void): ReserveResult {
  const snap = (used: number) => (modelId === "qwen-3.8-27b" ? fastUsage(used) : deepUsage(used));
  const commit = vi.fn(async (actual: number) => {
    const after = snap(actual);
    onCommit?.(after);
    return after;
  });
  const release = vi.fn(async () => {});
  leases.push({ modelId, estimate, commit, release });
  return { ok: true, usage: snap(estimate), lease: { reserved: estimate, commit, release } };
}

afterEach(() => {
  __setModelFactoryForTests(null);
  delete process.env.GROQ_API_KEY;
  vi.restoreAllMocks(); // console spies only (vitest 4 leaves vi.fn mocks alone)
});

describe("POST /api/chat - errors before streaming", () => {
  it("exports maxDuration = 60", () => {
    expect(maxDuration).toBe(60);
  });

  it("401 when unauthenticated", async () => {
    vi.mocked(auth).mockResolvedValue({ userId: null } as never);
    const res = await POST(req(body()));
    expect(res.status).toBe(401);
    expect((await res.json()).error.code).toBe("UNAUTHORIZED");
  });

  it("429 when rate limited", async () => {
    vi.mocked(chatRatelimit.limit).mockResolvedValue({ success: false } as never);
    const res = await POST(req(body()));
    expect(res.status).toBe(429);
    expect((await res.json()).error.code).toBe("RATE_LIMITED");
    expect(chatRatelimit.limit).toHaveBeenCalledWith(USER);
  });

  it("429 JSON carries the limiter's reset: retryAfterSeconds + resetAt (+ Retry-After header)", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-12T15:00:00Z"));
    try {
      const reset = Date.parse("2026-12-12T15:04:30Z");
      vi.mocked(chatRatelimit.limit).mockResolvedValue({ success: false, reset } as never);
      const res = await POST(req(body()));
      expect(res.status).toBe(429);
      expect(res.headers.get("retry-after")).toBe("270");
      expect(await res.json()).toEqual({
        error: {
          code: "RATE_LIMITED",
          message: "You've sent a lot of messages.",
          retryAfterSeconds: 270,
          resetAt: "2026-12-12T15:04:30.000Z",
        },
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("400 INVALID_JSON on a malformed body", async () => {
    const res = await POST(req(null, { raw: "{not json" }));
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("INVALID_JSON");
  });

  it("400 INVALID_BODY when the schema fails", async () => {
    const res = await POST(req(body({ model: "gpt-unknown" })));
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("INVALID_BODY");
    expect(saveUserMessage).not.toHaveBeenCalled();
  });

  it("404 (never 403) for a foreign or missing conversation, nothing saved", async () => {
    vi.mocked(getOrCreateConversation).mockRejectedValue(new ConversationNotFoundError());
    const res = await POST(req(body({ conversationId: CONV })));
    expect(res.status).toBe(404);
    expect((await res.json()).error.code).toBe("NOT_FOUND");
    expect(getOrCreateConversation).toHaveBeenCalledWith(USER, CONV, "What is mitosis?");
    expect(saveUserMessage).not.toHaveBeenCalled();
  });

  it("503 AI_NOT_CONFIGURED when no provider key is set", async () => {
    delete process.env.GROQ_API_KEY;
    const res = await POST(req(body()));
    expect(res.status).toBe(503);
    expect((await res.json()).error.code).toBe("AI_NOT_CONFIGURED");
    expect(saveUserMessage).not.toHaveBeenCalled();
  });
});

describe("POST /api/chat - streaming", () => {
  it("streams a UI message stream: data-conversation, then data-citations, before any text", async () => {
    const res = await POST(req(body()));
    expect(res.status).toBe(200);
    expect(res.headers.get("x-vercel-ai-ui-message-stream")).toBe("v1");

    const { chunks } = await readAll(res);
    const types = chunks.map((c) => c.type);
    const iConv = types.indexOf("data-conversation");
    const iCites = types.indexOf("data-citations");
    const iText = types.indexOf("text-delta");
    expect(iConv).toBeGreaterThanOrEqual(0);
    expect(iConv).toBeLessThan(iCites);
    expect(iCites).toBeLessThan(iText);
    expect(types.filter((t) => t === "start")).toHaveLength(1);
    expect(types[0]).toBe("start");

    expect(chunks[iConv].data).toEqual({ conversationId: CONV, title: "What is mitosis?" });
    expect(chunks[iCites].data).toEqual([CITE]);
    const text = chunks.filter((c) => c.type === "text-delta").map((c) => c.delta).join("");
    expect(text).toBe("Mitosis is cell division [S1].");
  });

  it("sends history + a user-role <notes> context message + the new message; no note text in instructions", async () => {
    vi.mocked(loadHistory).mockResolvedValue([
      { id: "h1", role: "user", parts: [{ type: "text", text: "Earlier question" }] },
      { id: "h2", role: "assistant", parts: [{ type: "data-citations", data: [] }, { type: "text", text: "Earlier answer" }] },
    ]);
    const res = await POST(req(body()));
    await readAll(res);

    const call = doStream.mock.calls[0][0] as LanguageModelV4CallOptions;
    expect(call.temperature).toBe(0.3);
    expect(call.maxOutputTokens).toBe(2000);

    const { system, rest } = sentPrompt();
    expect(system).toContain("Cite every claim");
    expect(system).toContain("Biology"); // title index
    expect(system).not.toContain("FULL CHUNK TEXT");
    expect(rest.map((m) => m.role)).toEqual(["user", "assistant", "user", "user"]);
    const users = userTexts(rest);
    expect(users[1]).toContain("<notes>");
    expect(users[1]).toContain("[S1] (Biology");
    expect(users[1]).toContain("FULL CHUNK TEXT about mitosis");
    expect(users[2]).toBe("What is mitosis?");
    expect(routeQuery).toHaveBeenCalledWith({
      message: "What is mitosis?",
      history: [
        { role: "user", text: "Earlier question" },
        { role: "assistant", text: "Earlier answer" },
      ],
    }, { meter: expect.anything() });
  });

  it("chitchat: retrieve not called, citations [], no not-found rule, no context message", async () => {
    vi.mocked(routeQuery).mockResolvedValue({ intent: "chitchat", query: "hi" });
    const res = await POST(req(body({ message: { id: "u1", role: "user", parts: [{ type: "text", text: "hi" }] } })));
    const { chunks } = await readAll(res);

    expect(retrieveWithTexts).not.toHaveBeenCalled();
    expect(chunks.find((c) => c.type === "data-citations")?.data).toEqual([]);
    const { system, rest } = sentPrompt();
    expect(system).not.toMatch(/No relevant notes were found|couldn't find/);
    expect(userTexts(rest).some((t) => t.includes("<notes>"))).toBe(false);
  });

  it("search with zero hits: not-found instruction, no context message", async () => {
    vi.mocked(retrieveWithTexts).mockResolvedValue({ citations: [], texts: new Map() });
    const res = await POST(req(body()));
    const { chunks } = await readAll(res);
    expect(chunks.find((c) => c.type === "data-citations")?.data).toEqual([]);
    const { system, rest } = sentPrompt();
    expect(system).toContain("No relevant notes were found");
    expect(userTexts(rest).some((t) => t.includes("<notes>"))).toBe(false);
    expect(lastCitations).not.toHaveBeenCalled();
  });

  it("follow-up with zero fresh hits reuses lastCitations (snippets as texts)", async () => {
    vi.mocked(routeQuery).mockResolvedValue({ intent: "followup", query: "mitosis simpler explanation" });
    vi.mocked(retrieveWithTexts).mockResolvedValue({ citations: [], texts: new Map() });
    vi.mocked(lastCitations).mockResolvedValue([CITE]);

    const res = await POST(req(body({ conversationId: CONV })));
    const { chunks } = await readAll(res);

    expect(retrieveWithTexts).toHaveBeenCalledWith(expect.objectContaining({ query: "mitosis simpler explanation" }));
    expect(lastCitations).toHaveBeenCalledWith(CONV, USER);
    expect(revalidateCitations).toHaveBeenCalledWith(USER, [CITE], []);
    expect(chunks.find((c) => c.type === "data-citations")?.data).toEqual([CITE]);
    const { system, rest } = sentPrompt();
    expect(system).toContain("Cite every claim");
    expect(userTexts(rest).find((t) => t.includes("<notes>"))).toContain(CITE.snippet);
  });

  it("follow-up reuse: only revalidated (renumbered) citations are sent and used as context", async () => {
    const gone: Citation = { ...CITE, id: "S1", noteId: NOTE, snippet: "DELETED NOTE SNIPPET" };
    const kept: Citation = { ...CITE, id: "S2", noteId: NOTE2, sourceName: "Chemistry", snippet: "KEPT SNIPPET" };
    const renumbered: Citation = { ...kept, id: "S1" };
    vi.mocked(routeQuery).mockResolvedValue({ intent: "followup", query: "q" });
    vi.mocked(retrieveWithTexts).mockResolvedValue({ citations: [], texts: new Map() });
    vi.mocked(lastCitations).mockResolvedValue([gone, kept]);
    vi.mocked(revalidateCitations).mockResolvedValue([renumbered]);

    const { chunks } = await readAll(await POST(req(body({ conversationId: CONV, noteIds: [NOTE2] }))));

    expect(revalidateCitations).toHaveBeenCalledWith(USER, [gone, kept], [NOTE2]);
    expect(chunks.find((c) => c.type === "data-citations")?.data).toEqual([renumbered]);
    const notes = userTexts(sentPrompt().rest).find((t) => t.includes("<notes>"))!;
    expect(notes).toContain("[S1] (Chemistry");
    expect(notes).toContain("KEPT SNIPPET");
    expect(notes).not.toContain("DELETED NOTE SNIPPET");
  });

  it("follow-up reuse where no citation survives revalidation takes the not-found path", async () => {
    vi.mocked(routeQuery).mockResolvedValue({ intent: "followup", query: "q" });
    vi.mocked(retrieveWithTexts).mockResolvedValue({ citations: [], texts: new Map() });
    vi.mocked(lastCitations).mockResolvedValue([CITE]);
    vi.mocked(revalidateCitations).mockResolvedValue([]);

    const { chunks } = await readAll(await POST(req(body({ conversationId: CONV }))));
    expect(chunks.find((c) => c.type === "data-citations")?.data).toEqual([]);
    const { system, rest } = sentPrompt();
    expect(system).toContain("No relevant notes were found");
    expect(userTexts(rest).some((t) => t.includes("<notes>"))).toBe(false);
  });

  it("budgets the history sent to the model (oldest dropped first, ~8k chars), stored history untouched", async () => {
    const history = Array.from({ length: 20 }, (_, i) => ({
      id: `h${i}`,
      role: (i % 2 === 0 ? "user" : "assistant") as "user" | "assistant",
      parts: [{ type: "text" as const, text: `turn${i} `.padEnd(4000, "x") }],
    }));
    vi.mocked(loadHistory).mockResolvedValue(history);
    vi.mocked(routeQuery).mockResolvedValue({ intent: "chitchat", query: "hi" });

    await readAll(await POST(req(body())));

    const { rest } = sentPrompt();
    const historyPart = rest.slice(0, -1); // everything before the new user message
    const chars = historyPart
      .map((m) => (m.content as { type: string; text?: string }[]).map((p) => p.text ?? "").join(""))
      .join("").length;
    expect(chars).toBeLessThanOrEqual(8000);
    expect(historyPart[0].role).toBe("user");
    expect(historyPart.length).toBe(2); // 2 x 4000 = 8000: the newest pair
    const first = (historyPart[0].content as { text: string }[])[0].text;
    expect(first.startsWith("turn18 ")).toBe(true);
    // the router still sees the stored history (it caps turns itself)
    expect(vi.mocked(routeQuery).mock.calls[0][0].history).toHaveLength(20);
  });

  it("looks up note titles concurrently with retrieval", async () => {
    let releaseRetrieval!: () => void;
    vi.mocked(retrieveWithTexts).mockImplementation(
      () =>
        new Promise((resolve) => {
          releaseRetrieval = () => resolve({ citations: [CITE], texts: new Map([["S1", "t"]]) });
        }),
    );
    const pending = POST(req(body()));
    await vi.waitFor(() => expect(listNoteTitles).toHaveBeenCalled());
    expect(retrieveWithTexts).toHaveBeenCalled();
    releaseRetrieval();
    expect((await pending).status).toBe(200);
  });

  it("RetrievalUnavailableError: still streams, instructions flag it, internal message not leaked", async () => {
    vi.mocked(retrieveWithTexts).mockRejectedValue(new RetrievalUnavailableError('Vector index "secret_idx" is missing.'));
    const res = await POST(req(body()));
    expect(res.status).toBe(200);
    const { text, chunks } = await readAll(res);

    expect(chunks.filter((c) => c.type === "text-delta").length).toBeGreaterThan(0);
    expect(chunks.find((c) => c.type === "data-citations")?.data).toEqual([]);
    expect(text).not.toContain("secret_idx");
    expect(sentPrompt().system).toContain("temporarily unavailable");
  });

  it("passes body noteIds to retrieve (k 6) and persists them on the conversation", async () => {
    const res = await POST(req(body({ noteIds: [NOTE, NOTE2] })));
    await readAll(res);
    expect(setConversationNoteIds).toHaveBeenCalledWith(CONV, USER, [NOTE, NOTE2]);
    expect(retrieveWithTexts).toHaveBeenCalledWith({ userId: USER, query: "What is mitosis?", noteIds: [NOTE, NOTE2], k: 5 });
  });

  it("falls back to the conversation's saved noteIds, then [] (all notes)", async () => {
    vi.mocked(getOrCreateConversation).mockResolvedValue({
      _id: new Types.ObjectId(CONV),
      userId: USER,
      title: "T",
      noteIds: [new Types.ObjectId(NOTE2)],
    } as never);
    await readAll(await POST(req(body({ conversationId: CONV }))));
    expect(setConversationNoteIds).not.toHaveBeenCalled();
    expect(retrieveWithTexts).toHaveBeenLastCalledWith(expect.objectContaining({ noteIds: [NOTE2] }));

    vi.mocked(getOrCreateConversation).mockResolvedValue({ _id: new Types.ObjectId(CONV), userId: USER, title: "T" } as never);
    await readAll(await POST(req(body({ conversationId: CONV }))));
    expect(retrieveWithTexts).toHaveBeenLastCalledWith(expect.objectContaining({ noteIds: [] }));
  });

  it("saves the user message before streaming starts", async () => {
    const res = await POST(req(body()));
    await readAll(res);
    expect(saveUserMessage).toHaveBeenCalledWith({ conversationId: CONV, userId: USER, message: body().message });
    const savedAt = vi.mocked(saveUserMessage).mock.invocationCallOrder[0];
    expect(savedAt).toBeLessThan(doStream.mock.invocationCallOrder[0]);
    expect(savedAt).toBeLessThan(vi.mocked(routeQuery).mock.invocationCallOrder[0]);
    // history is loaded before the new message is saved, so it never contains it
    expect(vi.mocked(loadHistory).mock.invocationCallOrder[0]).toBeLessThan(savedAt);
    expect(loadHistory).toHaveBeenCalledWith(CONV, USER, 20);
  });

  it("retry: reuses the stored user message when the newest stored row is the same user text (no duplicate save)", async () => {
    vi.mocked(loadHistory).mockResolvedValue([
      { id: "h1", role: "user", parts: [{ type: "text", text: "Earlier question" }] },
      { id: "h2", role: "assistant", parts: [{ type: "text", text: "Earlier answer" }] },
      { id: "h3", role: "user", parts: [{ type: "text", text: "What is mitosis?" }] },
    ]);
    const res = await POST(req(body()));
    await readAll(res);

    expect(saveUserMessage).not.toHaveBeenCalled();
    // the reused message is sent to the model once, not twice
    const { rest } = sentPrompt();
    expect(rest.map((m) => m.role)).toEqual(["user", "assistant", "user", "user"]);
    expect(userTexts(rest).filter((t) => t === "What is mitosis?")).toHaveLength(1);
    expect(vi.mocked(routeQuery).mock.calls[0][0].history).toEqual([
      { role: "user", text: "Earlier question" },
      { role: "assistant", text: "Earlier answer" },
    ]);
    await vi.waitFor(() => expect(saveAssistantMessage).toHaveBeenCalledTimes(1));
  });

  it("retry dedupe only applies to an identical newest user row: different text or an assistant row is saved", async () => {
    vi.mocked(loadHistory).mockResolvedValue([{ id: "h1", role: "user", parts: [{ type: "text", text: "Something else" }] }]);
    await readAll(await POST(req(body())));
    expect(saveUserMessage).toHaveBeenCalledTimes(1);

    vi.mocked(loadHistory).mockResolvedValue([
      { id: "h1", role: "user", parts: [{ type: "text", text: "What is mitosis?" }] },
      { id: "h2", role: "assistant", parts: [{ type: "text", text: "Mitosis is..." }] },
    ]);
    await readAll(await POST(req(body())));
    expect(saveUserMessage).toHaveBeenCalledTimes(2);
  });

  it("saves the assistant message on end with text parts, citations, model, truncated false", async () => {
    const res = await POST(req(body({ model: "gpt-oss-120b" })));
    await readAll(res);
    await vi.waitFor(() => expect(saveAssistantMessage).toHaveBeenCalledTimes(1));
    const arg = vi.mocked(saveAssistantMessage).mock.calls[0][0];
    expect(arg).toMatchObject({ conversationId: CONV, userId: USER, citations: [CITE], model: "gpt-oss-120b", truncated: false });
    const texts = arg.message.parts.filter((p) => p.type === "text").map((p) => (p as { text: string }).text);
    expect(texts.join("")).toBe("Mitosis is cell division [S1].");
  });

  it("persists partial reply on abort", async () => {
    installModel(async ({ abortSignal }) => ({
      stream: new ReadableStream<LanguageModelV4StreamPart>({
        async start(controller) {
          controller.enqueue({ type: "stream-start", warnings: [] });
          controller.enqueue({ type: "text-start", id: "t1" });
          controller.enqueue({ type: "text-delta", id: "t1", delta: "Mitosis " });
          await new Promise<void>((resolve) => {
            if (abortSignal?.aborted) resolve();
            abortSignal?.addEventListener("abort", () => resolve(), { once: true });
          });
          controller.error(abortSignal?.reason ?? new Error("aborted"));
        },
      }),
    }));
    const ac = new AbortController();
    const res = await POST(req(body(), { signal: ac.signal }));
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let seen = "";
    while (!seen.includes('"text-delta"')) {
      const { value, done } = await reader.read();
      if (done) break;
      seen += decoder.decode(value, { stream: true });
    }
    expect(seen).toContain("Mitosis ");

    // Client disconnects: the request signal aborts and the response body is cancelled.
    ac.abort();
    await reader.cancel().catch(() => {});

    await vi.waitFor(() => expect(saveAssistantMessage).toHaveBeenCalledTimes(1));
    const arg = vi.mocked(saveAssistantMessage).mock.calls[0][0];
    expect(arg.truncated).toBe(true);
    expect(arg.citations).toEqual([CITE]);
    const texts = arg.message.parts.filter((p) => p.type === "text").map((p) => (p as { text: string }).text);
    expect(texts.join("")).toBe("Mitosis ");
    expect(doStream.mock.calls[0][0].abortSignal).toBeDefined();
  });

  // Production, 2026-12-20: on Vercel, Stop didn't abort anything (request cancellation is opt-in), so the
  // full reply was generated, charged and saved. With cancellation on, the invocation can be terminated on
  // disconnect, so the partial save and usage reconcile run under after() until they finish.
  it("keeps the partial save and the usage reconcile alive under after() when the client stops", async () => {
    afterCallbacks.length = 0;
    let releaseSave!: () => void;
    vi.mocked(saveAssistantMessage).mockImplementationOnce(
      () => new Promise((resolve) => (releaseSave = () => resolve(undefined as never))),
    );
    installModel(async ({ abortSignal }) => ({
      stream: new ReadableStream<LanguageModelV4StreamPart>({
        async start(controller) {
          controller.enqueue({ type: "stream-start", warnings: [] });
          controller.enqueue({ type: "text-start", id: "t1" });
          controller.enqueue({ type: "text-delta", id: "t1", delta: "Mitosis " });
          await new Promise<void>((resolve) => abortSignal?.addEventListener("abort", () => resolve(), { once: true }));
          controller.error(abortSignal?.reason ?? new Error("aborted"));
        },
      }),
    }));
    const ac = new AbortController();
    const res = await POST(req(body(), { signal: ac.signal }));
    expect(afterCallbacks).toHaveLength(1);
    const reader = res.body!.getReader();
    let seen = "";
    while (!seen.includes('"text-delta"')) {
      const { value, done } = await reader.read();
      if (done) break;
      seen += new TextDecoder().decode(value);
    }
    ac.abort();
    await reader.cancel().catch(() => {});

    let kept = false;
    const keepAlive = Promise.resolve(afterCallbacks[0]()).then(() => (kept = true));
    await vi.waitFor(() => expect(saveAssistantMessage).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 20));
    expect(kept, "after() must wait for the partial reply to be saved").toBe(false);
    releaseSave();
    await keepAlive;
    expect(kept).toBe(true);
    expect(vi.mocked(saveAssistantMessage).mock.calls[0][0].truncated).toBe(true);
  });

  it("after() also settles when nothing was generated (no assistant row to save)", async () => {
    afterCallbacks.length = 0;
    installModel(async () => {
      throw new APICallError({ message: "boom", url: "x", requestBodyValues: {}, statusCode: 500, isRetryable: false });
    });
    const res = await POST(req(body()));
    await res.text();
    await Promise.race([
      Promise.resolve(afterCallbacks[0]()),
      new Promise((_, reject) => setTimeout(() => reject(new Error("after() never settled")), 2_000)),
    ]);
    expect(saveAssistantMessage).not.toHaveBeenCalled();
  });

  it("marks the reply truncated when the provider errors after text began", async () => {
    installModel(async () => ({
      stream: convertArrayToReadableStream<LanguageModelV4StreamPart>([
        { type: "stream-start", warnings: [] },
        { type: "text-start", id: "t1" },
        { type: "text-delta", id: "t1", delta: "Mitosis " },
        { type: "error", error: new Error("upstream connection reset by 10.0.0.7") },
      ]),
    }));
    const { text, chunks } = await readAll(await POST(req(body())));
    expect(text).not.toContain("10.0.0.7");
    expect(chunks.find((c) => c.type === "error")?.errorText).toBe(toUserMessage(new Error("x")));
    await vi.waitFor(() => expect(saveAssistantMessage).toHaveBeenCalledTimes(1));
    expect(vi.mocked(saveAssistantMessage).mock.calls[0][0].truncated).toBe(true);
  });

  it("provider failure before the first token (no fallback): error part has toUserMessage text, nothing saved", async () => {
    const raw = new Error("Groq says: invalid_request upstream 10.1.2.3 stack trace here");
    installModel(async () => {
      throw raw;
    });
    const res = await POST(req(body()));
    expect(res.status).toBe(200);
    const { text, chunks } = await readAll(res);

    const err = chunks.find((c) => c.type === "error");
    expect(err?.errorText).toBe(toUserMessage(raw));
    expect(text).not.toContain("10.1.2.3");
    expect(text).not.toContain("invalid_request");
    expect(chunks.some((c) => c.type === "text-delta")).toBe(false);
    // give onEnd a chance to run, then confirm no assistant row was written
    await new Promise((r) => setTimeout(r, 20));
    expect(saveAssistantMessage).not.toHaveBeenCalled();
    expect(saveUserMessage).toHaveBeenCalledTimes(1);
  });

  it("model limit reached: a data-rate-limit part, then the error 'Limit reached.'; no provider text, nothing saved", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-12T15:00:00Z"));
    try {
      const limited = new APICallError({
        message: "secret groq text: org_abc limit 8000 TPM",
        url: "https://api.groq.test",
        requestBodyValues: {},
        statusCode: 429,
        responseHeaders: { "x-ratelimit-reset-tokens": "2m59.56s" },
        responseBody: '{"error":{"message":"secret groq body"}}',
      });
      installModel(async () => {
        throw limited;
      });
      const { text, chunks } = await readAll(await POST(req(body({ model: "gpt-oss-120b" }))));

      const types = chunks.map((c) => c.type);
      const iLimit = types.indexOf("data-rate-limit");
      const iErr = types.indexOf("error");
      expect(iLimit).toBeGreaterThanOrEqual(0);
      expect(iLimit).toBeLessThan(iErr);
      expect(chunks[iLimit].data).toEqual({
        scope: "model",
        modelId: "gpt-oss-120b",
        modelLabel: "GPT (deeper analysis)",
        retryAfterSeconds: 180,
        resetAt: "2026-12-12T15:02:59.560Z",
      });
      expect(chunks[iLimit].transient).toBe(true);
      expect(chunks[iErr].errorText).toBe("Limit reached.");
      expect(text).not.toMatch(/secret|org_abc|8000/);
      await new Promise((r) => setTimeout(r, 20));
      expect(saveAssistantMessage).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("search paused by an embedding limit: data-rate-limit scope search, the answer still streams", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.mocked(retrieveWithTexts).mockRejectedValue(
      new RetrievalUnavailableError("Could not embed the query.", { resetAt: "2099-01-01T00:00:00.000Z" }),
    );
    const { chunks } = await readAll(await POST(req(body())));
    const limit = chunks.find((c) => c.type === "data-rate-limit");
    expect(limit?.data).toMatchObject({ scope: "search", resetAt: "2099-01-01T00:00:00.000Z" });
    expect(limit?.transient).toBeUndefined(); // attached to the answer, shown above it
    expect(chunks.filter((c) => c.type === "text-delta").length).toBeGreaterThan(0);
    expect(sentPrompt().system).toContain("temporarily unavailable");
  });

  it("search unavailable for other reasons: no data-rate-limit part", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.mocked(retrieveWithTexts).mockRejectedValue(new RetrievalUnavailableError("Vector search failed."));
    const { chunks } = await readAll(await POST(req(body())));
    expect(chunks.some((c) => c.type === "data-rate-limit")).toBe(false);
  });

  it("a persistence failure on end is logged, never surfaced into the stream", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(saveAssistantMessage).mockRejectedValue(new Error("mongo write failed at 10.9.9.9"));
    const res = await POST(req(body()));
    const { text, chunks } = await readAll(res);
    expect(chunks.some((c) => c.type === "error")).toBe(false);
    expect(text).not.toContain("10.9.9.9");
    await vi.waitFor(() => expect(spy).toHaveBeenCalled());
    spy.mockRestore();
  });
});

describe("POST /api/chat - daily token allowance", () => {
  /** A model that streams one answer and reports `usage` on finish. */
  function modelWithUsage(input: number, output: number, reasoning = 0) {
    installModel(async () => ({
      stream: convertArrayToReadableStream<LanguageModelV4StreamPart>([
        { type: "stream-start", warnings: [] },
        { type: "text-start", id: "t1" },
        { type: "text-delta", id: "t1", delta: "Mitosis is cell division." },
        { type: "text-end", id: "t1" },
        {
          type: "finish",
          finishReason: FINISH,
          usage: {
            inputTokens: { total: input, noCache: input, cacheRead: undefined, cacheWrite: undefined },
            outputTokens: { total: output, text: output - reasoning, reasoning },
          },
        },
      ]),
    }));
  }
  const replyLease = (modelId = "qwen-3.8-27b") => leases.find((l) => l.modelId === modelId)!;

  it("blocked before any provider call when the selected model's allowance is used: 429 ALLOWANCE_REACHED, nothing saved or reserved", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-15T15:00:00Z"));
    try {
      vi.mocked(getUsage).mockResolvedValue([fastUsage(50_000), deepUsage(1_200)]);
      const res = await POST(req(body({ timeZone: "Asia/Karachi" })));
      expect(res.status).toBe(429);
      expect(res.headers.get("retry-after")).toBe(String(4 * 3600));
      expect(await res.json()).toEqual({
        error: {
          code: "ALLOWANCE_REACHED",
          message: "You've used today's allowance for Qwen (fast responses).",
          modelId: "qwen-3.8-27b",
          modelLabel: "Qwen (fast responses)",
          used: 50_000,
          allowance: 50_000,
          resetAt: RESET,
          retryAfterSeconds: 4 * 3600,
          alternative: { modelId: "gpt-oss-120b", modelLabel: "GPT (deeper analysis)" },
        },
      });
    } finally {
      vi.useRealTimers();
    }
    expect(doStream).not.toHaveBeenCalled();
    expect(routeQuery).not.toHaveBeenCalled();
    expect(getOrCreateConversation).not.toHaveBeenCalled();
    expect(saveUserMessage).not.toHaveBeenCalled();
    expect(reserveUsage).not.toHaveBeenCalled();
    expect(getUsage).toHaveBeenCalledWith(USER, "Asia/Karachi");
  });

  it("fails closed (503) when the selected model's usage entry is missing", async () => {
    vi.mocked(getUsage).mockResolvedValue([deepUsage(0)]);
    const res = await POST(req(body()));
    expect(res.status).toBe(503);
    expect((await res.json()).error.code).toBe("USAGE_UNAVAILABLE");
    expect(doStream).not.toHaveBeenCalled();
    expect(routeQuery).not.toHaveBeenCalled();
  });

  it("the other model still answers when only one allowance is used up", async () => {
    vi.mocked(getUsage).mockResolvedValue([fastUsage(50_000), deepUsage(1_200)]);
    const res = await POST(req(body({ model: "gpt-oss-120b" })));
    expect(res.status).toBe(200);
    await readAll(res);
    expect(doStream).toHaveBeenCalledTimes(1);
  });

  it("no alternative is offered when both are used up", async () => {
    vi.mocked(getUsage).mockResolvedValue([fastUsage(50_000), deepUsage(25_000)]);
    const res = await POST(req(body()));
    expect((await res.json()).error.alternative).toBeUndefined();
  });

  it("uses the student's server-stored zone (the requested one only goes through studentTimeZone's rules)", async () => {
    vi.mocked(studentTimeZone).mockResolvedValue("Pacific/Kiritimati");
    await readAll(await POST(req(body({ timeZone: "Etc/GMT+12" }))));
    expect(studentTimeZone).toHaveBeenCalledWith(USER, "Etc/GMT+12");
    expect(getUsage).toHaveBeenCalledWith(USER, "Pacific/Kiritimati");
    expect(reserveUsage).toHaveBeenCalledWith(USER, "qwen-3.8-27b", expect.any(Number), "Pacific/Kiritimati");
    expect(usageMeter).toHaveBeenCalledWith(USER, "qwen-3.8-27b", "Pacific/Kiritimati", expect.any(Function));
  });

  it("a client can't send its own usage or allowance numbers (strict schema)", async () => {
    const res = await POST(req(body({ used: 0, allowance: 10_000_000 })));
    expect(res.status).toBe(400);
    expect(getUsage).not.toHaveBeenCalled();
  });

  it("reserves an upper bound (prompt chars / 4 + max output) before the model call, then reconciles to totalTokens", async () => {
    modelWithUsage(1_800, 700, 400);
    vi.mocked(reserveUsage).mockImplementation(async (_u, modelId, estimate) => {
      expect(doStream).not.toHaveBeenCalled(); // reserved first
      return grantedLease(modelId, estimate);
    });
    const { chunks } = await readAll(await POST(req(body({ model: "gpt-oss-120b", timeZone: "Asia/Karachi" }))));
    const lease = replyLease("gpt-oss-120b");
    expect(lease.estimate).toBeGreaterThan(2000); // 2000 max output + the prompt
    expect(lease.commit).toHaveBeenCalledWith(2_500);
    expect(lease.release).not.toHaveBeenCalled();
    expect(chunks.filter((c) => c.type === "data-usage")).toEqual([{ type: "data-usage", data: deepUsage(2_500), transient: true }]);
  });

  it("a reservation refused (parallel requests used the room): 429 before the model call, with the other model offered", async () => {
    vi.mocked(getUsage).mockResolvedValue([fastUsage(48_000), deepUsage(0)]);
    vi.mocked(reserveUsage).mockResolvedValue({ ok: false, usage: fastUsage(48_000) });
    const res = await POST(req(body()));
    expect(res.status).toBe(429);
    const err = (await res.json()).error;
    expect(err).toMatchObject({ code: "ALLOWANCE_REACHED", used: 48_000, alternative: { modelId: "gpt-oss-120b" } });
    expect(doStream).not.toHaveBeenCalled();
  });

  it("a reply that crosses the allowance finishes and is counted; the next request is blocked", async () => {
    vi.mocked(getUsage).mockResolvedValue([fastUsage(49_900), deepUsage(0)]);
    modelWithUsage(300, 200);
    const { chunks } = await readAll(await POST(req(body())));
    const text = chunks.filter((c) => c.type === "text-delta").map((c) => c.delta).join("");
    expect(text).toBe("Mitosis is cell division.");
    expect(replyLease().commit).toHaveBeenCalledWith(500);

    vi.mocked(getUsage).mockResolvedValue([fastUsage(50_400), deepUsage(0)]);
    doStream.mockClear();
    const next = await POST(req(body()));
    expect(next.status).toBe(429);
    expect(doStream).not.toHaveBeenCalled();
  });

  it("the router reserves on the fast model's meter, whichever model answers; both meters move", async () => {
    vi.mocked(routeQuery).mockImplementation(async (input, deps) => {
      const r = await deps!.meter!.reserve(600);
      if (r.ok) await r.lease.commit(120);
      return { intent: "search", query: input.message };
    });
    const { chunks } = await readAll(await POST(req(body({ model: "gpt-oss-120b" }))));
    expect(usageMeter).toHaveBeenCalledWith(USER, "qwen-3.8-27b", "UTC", expect.any(Function));
    const router = leases.find((l) => l.modelId === "qwen-3.8-27b")!;
    expect(router.estimate).toBe(600);
    expect(router.commit).toHaveBeenCalledWith(120);
    const usage = chunks.filter((c) => c.type === "data-usage").map((c) => c.data as ModelUsage);
    expect(usage).toEqual([fastUsage(120), deepUsage(2)]);
  });

  it("an aborted reply reconciles with the chars / 4 estimate of the prompt and the text so far", async () => {
    installModel(async ({ abortSignal }) => ({
      stream: new ReadableStream<LanguageModelV4StreamPart>({
        async start(controller) {
          controller.enqueue({ type: "stream-start", warnings: [] });
          controller.enqueue({ type: "text-start", id: "t1" });
          controller.enqueue({ type: "text-delta", id: "t1", delta: "Mitosis ".repeat(50) });
          await new Promise<void>((resolve) => abortSignal?.addEventListener("abort", () => resolve(), { once: true }));
          controller.error(abortSignal?.reason ?? new Error("aborted"));
        },
      }),
    }));
    const ac = new AbortController();
    const res = await POST(req(body(), { signal: ac.signal }));
    const reader = res.body!.getReader();
    let seen = "";
    while (!seen.includes('"text-delta"')) {
      const { value, done } = await reader.read();
      if (done) break;
      seen += new TextDecoder().decode(value);
    }
    ac.abort();
    await reader.cancel().catch(() => {});
    const lease = replyLease();
    await vi.waitFor(() => expect(lease.commit).toHaveBeenCalledTimes(1));
    const [tokens] = lease.commit.mock.calls[0];
    expect(tokens).toBeGreaterThan(100); // 400 output chars + the prompt
    expect(tokens).toBeLessThan(lease.estimate); // well under the 2000-token output bound
    expect(lease.release).not.toHaveBeenCalled();
  });

  it("a provider failure before any output releases the whole reservation", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    installModel(async () => {
      throw new Error("down");
    });
    await readAll(await POST(req(body())));
    const lease = replyLease();
    await vi.waitFor(() => expect(lease.release).toHaveBeenCalledTimes(1));
    expect(lease.commit).not.toHaveBeenCalled();
  });

  it("a failed reconcile (commit null) never breaks the reply; no data-usage part", async () => {
    vi.mocked(reserveUsage).mockImplementation(async (_u, modelId, estimate) => {
      const granted = grantedLease(modelId, estimate);
      if (granted.ok) granted.lease.commit = vi.fn(async () => null);
      return granted;
    });
    const { chunks } = await readAll(await POST(req(body())));
    expect(chunks.some((c) => c.type === "error")).toBe(false);
    expect(chunks.some((c) => c.type === "data-usage")).toBe(false);
  });
});
