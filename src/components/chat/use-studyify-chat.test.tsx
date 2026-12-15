import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { StudyifyUIMessage } from "@/lib/chat/ui-message";

const replace = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace, push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/chat",
}));

import { buildChatRequestBody, chatErrorMessage, useStudyifyChat } from "./use-studyify-chat";

const CONV = "507f1f77bcf86cd799439011";
const CONV2 = "507f1f77bcf86cd799439022";
const NOTE = "507f1f77bcf86cd799439012";

function sseBody(chunks: object[]): string {
  return chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("") + "data: [DONE]\n\n";
}

function streamResponse(chunks: object[]): Response {
  return new Response(sseBody(chunks), {
    headers: { "content-type": "text/event-stream", "x-vercel-ai-ui-message-stream": "v1" },
  });
}

const reply = (conversationId = CONV, text = "Mitosis is division [S1].") => [
  { type: "start" },
  { type: "data-conversation", data: { conversationId, title: "What is mitosis?" } },
  { type: "data-citations", data: [{ id: "S1", noteId: NOTE, sourceName: "Biology", locLabel: "p. 4", snippet: "s", score: 0.9 }] },
  { type: "start-step" },
  { type: "reasoning-start", id: "r1" },
  { type: "reasoning-delta", id: "r1", delta: "hidden thoughts" },
  { type: "reasoning-end", id: "r1" },
  { type: "text-start", id: "t1" },
  { type: "text-delta", id: "t1", delta: text },
  { type: "text-end", id: "t1" },
  { type: "finish-step" },
  { type: "finish" },
];

let fetchMock: ReturnType<typeof vi.fn>;

function chatCalls() {
  return fetchMock.mock.calls.filter(([url]) => url === "/api/chat");
}
function sentBody(i = 0) {
  return JSON.parse(chatCalls()[i][1].body as string);
}

const defaults = { conversationId: null, model: "qwen-3.8-27b" as const, noteIds: [] as string[] };

beforeEach(() => {
  replace.mockReset();
  fetchMock = vi.fn(async () => streamResponse(reply()));
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("buildChatRequestBody", () => {
  it("strips the client message to { id, role, text parts } and copies only known body keys", () => {
    const messages: StudyifyUIMessage[] = [
      {
        id: "m1",
        role: "user",
        metadata: { model: "qwen-3.8-27b" },
        parts: [
          { type: "text", text: "Hello", state: "done" },
          { type: "file", mediaType: "image/png", url: "data:x" },
          { type: "text", text: " there" },
        ],
      },
    ];
    expect(
      buildChatRequestBody(messages, { conversationId: CONV, noteIds: [NOTE], model: "gpt-oss-120b", extra: 1 }),
    ).toStrictEqual({
      conversationId: CONV,
      message: { id: "m1", role: "user", parts: [{ type: "text", text: "Hello" }, { type: "text", text: " there" }] },
      noteIds: [NOTE],
      model: "gpt-oss-120b",
    });
  });

  it("omits conversationId for a new chat; All notes is sent as noteIds: []", () => {
    const body = buildChatRequestBody([{ id: "m1", role: "user", parts: [{ type: "text", text: "Hi" }] }], {
      model: "qwen-3.8-27b",
      noteIds: [],
    });
    expect(body).toStrictEqual({ message: { id: "m1", role: "user", parts: [{ type: "text", text: "Hi" }] }, noteIds: [], model: "qwen-3.8-27b" });
  });

  it("copies the browser time zone when given (only a string)", () => {
    const messages: StudyifyUIMessage[] = [{ id: "m1", role: "user", parts: [{ type: "text", text: "Hi" }] }];
    expect(buildChatRequestBody(messages, { model: "qwen-3.8-27b", timeZone: "Asia/Karachi" }).timeZone).toBe("Asia/Karachi");
    expect("timeZone" in buildChatRequestBody(messages, { model: "qwen-3.8-27b", timeZone: 5 })).toBe(false);
  });
});

describe("chatErrorMessage", () => {
  it("uses the JSON error message of a failed request", () => {
    const err = Object.assign(new Error(JSON.stringify({ error: { code: "RATE_LIMITED", message: "Too many messages." } })), { statusCode: 429 });
    expect(chatErrorMessage(err)).toBe("Too many messages.");
  });

  it("keeps stream error text, but never shows raw HTML / non-JSON HTTP bodies", () => {
    expect(chatErrorMessage(new Error("The AI service is busy. Try again."))).toBe("The AI service is busy. Try again.");
    const html = Object.assign(new Error("<!DOCTYPE html><html>500</html>"), { statusCode: 500 });
    expect(chatErrorMessage(html)).toBe("Something went wrong. Please try again.");
    expect(chatErrorMessage(new TypeError("Failed to fetch"))).toMatch(/connection/i);
  });
});

describe("useStudyifyChat", () => {
  it("POSTs exactly { message, noteIds, model, timeZone } for a new chat (no metadata, no part state, no chat id)", async () => {
    const { result } = renderHook(() => useStudyifyChat({ ...defaults, noteIds: [NOTE] }));
    await act(async () => {
      await result.current.send("What is mitosis?");
    });
    expect(chatCalls()).toHaveLength(1);
    const [, init] = chatCalls()[0];
    expect(init.method).toBe("POST");
    const body = sentBody();
    expect(Object.keys(body).sort()).toEqual(["message", "model", "noteIds", "timeZone"]);
    expect(body.timeZone).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
    expect(body.message).toStrictEqual({ id: body.message.id, role: "user", parts: [{ type: "text", text: "What is mitosis?" }] });
    expect(typeof body.message.id).toBe("string");
    expect(body.noteIds).toEqual([NOTE]);
    expect(body.model).toBe("qwen-3.8-27b");
  });

  it("All notes sends noteIds: [] (always the exact selection)", async () => {
    const { result } = renderHook(() => useStudyifyChat({ ...defaults, noteIds: [] }));
    await act(async () => {
      await result.current.send("Hi");
    });
    expect(Object.keys(sentBody()).sort()).toEqual(["message", "model", "noteIds", "timeZone"]);
    expect(sentBody().noteIds).toEqual([]);
  });

  it("adopts the conversation id from data-conversation: URL ?c=, callback, and the next request", async () => {
    const onConversation = vi.fn();
    const { result } = renderHook(() => useStudyifyChat({ ...defaults, onConversation }));
    await act(async () => {
      await result.current.send("What is mitosis?");
    });
    await waitFor(() => expect(result.current.conversationId).toBe(CONV));
    expect(replace).toHaveBeenCalledWith(`?c=${CONV}`, { scroll: false });
    expect(onConversation).toHaveBeenCalledWith({ conversationId: CONV, title: "What is mitosis?" });
    // streamed text and citations arrive in the assistant message; the chat was not reset by the adoption
    const last = result.current.messages.at(-1)!;
    expect(last.role).toBe("assistant");
    expect(last.parts.some((p) => p.type === "text" && p.text === "Mitosis is division [S1].")).toBe(true);
    expect(result.current.messages).toHaveLength(2);

    await act(async () => {
      await result.current.send("And meiosis?");
    });
    expect(sentBody(1).conversationId).toBe(CONV);
    expect(sentBody(1).message.parts).toEqual([{ type: "text", text: "And meiosis?" }]);
  });

  it("a 429 JSON error surfaces its message; Retry regenerates by resending the same user message", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: { code: "RATE_LIMITED", message: "Too many messages. Please wait a few minutes and try again." } }), {
        status: 429,
        headers: { "content-type": "application/json" },
      }),
    );
    const { result } = renderHook(() => useStudyifyChat(defaults));
    await act(async () => {
      await result.current.send("What is mitosis?");
    });
    await waitFor(() => expect(result.current.status).toBe("error"));
    expect(result.current.errorText).toBe("Too many messages. Please wait a few minutes and try again.");

    await act(async () => {
      await result.current.retry();
    });
    expect(chatCalls()).toHaveLength(2);
    expect(sentBody(1).message).toStrictEqual(sentBody(0).message);
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(result.current.errorText).toBeNull();
    expect(result.current.messages.map((m) => m.role)).toEqual(["user", "assistant"]);
  });

  it("an app 429 with a reset: limit { scope user, message, resetAt }", async () => {
    const resetAt = "2026-12-12T15:04:30.000Z";
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ error: { code: "RATE_LIMITED", message: "You've sent a lot of messages.", retryAfterSeconds: 270, resetAt } }),
        { status: 429, headers: { "content-type": "application/json" } },
      ),
    );
    const { result } = renderHook(() => useStudyifyChat(defaults));
    await act(async () => {
      await result.current.send("Hi");
    });
    await waitFor(() => expect(result.current.status).toBe("error"));
    expect(result.current.limit).toEqual({ scope: "user", message: "You've sent a lot of messages.", resetAt });
    expect(result.current.errorText).toBe("You've sent a lot of messages.");
  });

  it("a model limit: the data-rate-limit part becomes limit { scope model }; cleared by the next request", async () => {
    const resetAt = "2026-12-12T15:02:59.560Z";
    fetchMock.mockResolvedValueOnce(
      streamResponse([
        { type: "start" },
        { type: "data-conversation", data: { conversationId: CONV, title: "t" } },
        { type: "data-citations", data: [] },
        {
          type: "data-rate-limit",
          data: { scope: "model", modelId: "qwen-3.8-27b", modelLabel: "Qwen (fast responses)", retryAfterSeconds: 180, resetAt },
          transient: true,
        },
        { type: "error", errorText: "Limit reached." },
      ]),
    );
    const { result } = renderHook(() => useStudyifyChat(defaults));
    await act(async () => {
      await result.current.send("Hi");
    });
    await waitFor(() => expect(result.current.status).toBe("error"));
    expect(result.current.errorText).toBe("Limit reached.");
    expect(result.current.limit).toEqual({ scope: "model", modelId: "qwen-3.8-27b", modelLabel: "Qwen (fast responses)", resetAt });

    await act(async () => {
      await result.current.retry();
    });
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(result.current.limit).toBeNull();
  });

  it("a data-usage part goes to onUsage (the meter)", async () => {
    const usage = { modelId: "qwen-3.8-27b", label: "Qwen (fast responses)", used: 2_500, allowance: 50_000, resetAt: "2026-12-15T19:00:00.000Z" };
    fetchMock.mockResolvedValueOnce(streamResponse([...reply().slice(0, -1), { type: "data-usage", data: usage, transient: true }, { type: "finish" }]));
    const onUsage = vi.fn();
    const { result } = renderHook(() => useStudyifyChat({ ...defaults, onUsage }));
    await act(async () => {
      await result.current.send("Hi");
    });
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(onUsage).toHaveBeenCalledWith(usage);
  });

  it("a 429 ALLOWANCE_REACHED: limit { scope allowance } and the meter learns the server's numbers", async () => {
    const resetAt = "2026-12-15T19:00:00.000Z";
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          error: {
            code: "ALLOWANCE_REACHED",
            message: "You've used today's allowance for Qwen (fast responses).",
            modelId: "qwen-3.8-27b",
            modelLabel: "Qwen (fast responses)",
            used: 50_100,
            allowance: 50_000,
            resetAt,
            retryAfterSeconds: 3600,
          },
        }),
        { status: 429, headers: { "content-type": "application/json" } },
      ),
    );
    const onUsage = vi.fn();
    const { result } = renderHook(() => useStudyifyChat({ ...defaults, onUsage }));
    await act(async () => {
      await result.current.send("Hi");
    });
    await waitFor(() => expect(result.current.status).toBe("error"));
    expect(result.current.limit).toEqual({
      scope: "allowance",
      modelId: "qwen-3.8-27b",
      modelLabel: "Qwen (fast responses)",
      used: 50_100,
      allowance: 50_000,
      resetAt,
    });
    expect(onUsage).toHaveBeenCalledWith({
      modelId: "qwen-3.8-27b",
      label: "Qwen (fast responses)",
      used: 50_100,
      allowance: 50_000,
      resetAt,
    });
  });

  it("other errors carry no limit", async () => {
    fetchMock.mockResolvedValueOnce(streamResponse([{ type: "start" }, { type: "error", errorText: "The AI request failed. Please try again." }]));
    const { result } = renderHook(() => useStudyifyChat(defaults));
    await act(async () => {
      await result.current.send("Hi");
    });
    await waitFor(() => expect(result.current.status).toBe("error"));
    expect(result.current.limit).toBeNull();
  });

  it("an error part during streaming shows its (user-safe) text", async () => {
    fetchMock.mockResolvedValueOnce(
      streamResponse([{ type: "start" }, { type: "data-conversation", data: { conversationId: CONV, title: "t" } }, { type: "error", errorText: "The AI service is busy. Try again." }]),
    );
    const { result } = renderHook(() => useStudyifyChat(defaults));
    await act(async () => {
      await result.current.send("Hi");
    });
    await waitFor(() => expect(result.current.errorText).toBe("The AI service is busy. Try again."));
  });

  it("loads the ?c= conversation on mount, then reports its saved scope and model", async () => {
    const stored: StudyifyUIMessage[] = [
      { id: "s1", role: "user", parts: [{ type: "text", text: "Old question" }] },
      { id: "s2", role: "assistant", parts: [{ type: "text", text: "Old answer" }] },
    ];
    fetchMock.mockImplementation(async (url: string) =>
      url === `/api/chat/conversations/${CONV}`
        ? Response.json({ conversation: { _id: CONV, title: "Old", noteIds: [NOTE], lastModel: "gpt-oss-120b" }, messages: stored })
        : streamResponse(reply()),
    );
    const onLoaded = vi.fn();
    const { result } = renderHook(() => useStudyifyChat({ ...defaults, conversationId: CONV, onLoaded }));
    expect(result.current.loading).toBe(true);
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.messages.map((m) => m.id)).toEqual(["s1", "s2"]);
    expect(result.current.conversationId).toBe(CONV);
    expect(onLoaded).toHaveBeenCalledWith({ noteIds: [NOTE], lastModel: "gpt-oss-120b" });
  });

  it("a conversation that fails to load falls back to a new chat with a message, cleared on the next send", async () => {
    fetchMock.mockImplementation(async (url: string) =>
      url === `/api/chat/conversations/${CONV}` ? Response.json({ message: "Conversation not found." }, { status: 404 }) : streamResponse(reply(CONV2)),
    );
    const { result } = renderHook(() => useStudyifyChat({ ...defaults, conversationId: CONV }));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.loadError).toBe("That conversation no longer exists.");
    expect(result.current.conversationId).toBeNull();
    expect(replace).toHaveBeenCalledWith("/chat", { scroll: false });
    await act(async () => {
      await result.current.send("Hi");
    });
    expect(result.current.loadError).toBeNull();
    expect(sentBody().conversationId).toBeUndefined();
  });

  it("switching conversations stops the running stream first, then loads the other conversation", async () => {
    let streamSignal: AbortSignal | undefined;
    const order: string[] = [];
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url === "/api/chat") {
        streamSignal = init?.signal ?? undefined;
        streamSignal?.addEventListener("abort", () => order.push("abort"));
        // a stream that never finishes on its own
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode(sseBody([{ type: "start" }, { type: "text-start", id: "t1" }, { type: "text-delta", id: "t1", delta: "partial" }]).replace("data: [DONE]\n\n", "")));
            streamSignal?.addEventListener("abort", () => controller.error(new DOMException("aborted", "AbortError")));
          },
        });
        return new Response(body, { headers: { "content-type": "text/event-stream" } });
      }
      order.push(`load ${url}`);
      return Response.json({ conversation: { _id: CONV2, title: "Other", noteIds: [] }, messages: [{ id: "o1", role: "user", parts: [{ type: "text", text: "Other chat" }] }] });
    });
    const { result } = renderHook(() => useStudyifyChat(defaults));
    act(() => {
      void result.current.send("Long question");
    });
    await waitFor(() => expect(result.current.status).toBe("streaming"));

    await act(async () => {
      await result.current.openConversation(CONV2);
    });
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(order).toEqual(["abort", `load /api/chat/conversations/${CONV2}`]);
    expect(streamSignal?.aborted).toBe(true);
    expect(replace).toHaveBeenCalledWith(`?c=${CONV2}`, { scroll: false });
    expect(result.current.conversationId).toBe(CONV2);
    expect(result.current.messages.map((m) => m.id)).toEqual(["o1"]);
  });

  it("New chat stops, clears the thread and the URL", async () => {
    const { result } = renderHook(() => useStudyifyChat(defaults));
    await act(async () => {
      await result.current.send("What is mitosis?");
    });
    await waitFor(() => expect(result.current.conversationId).toBe(CONV));
    await act(async () => {
      await result.current.newChat();
    });
    expect(result.current.messages).toEqual([]);
    expect(result.current.conversationId).toBeNull();
    expect(replace).toHaveBeenLastCalledWith("/chat", { scroll: false });
    await act(async () => {
      await result.current.send("Fresh");
    });
    expect(sentBody(1).conversationId).toBeUndefined();
  });
});
