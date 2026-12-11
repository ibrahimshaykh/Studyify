import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { streamText, APICallError } from "ai";
import { MockLanguageModelV4, convertArrayToReadableStream } from "ai/test";
import type { LanguageModelV4StreamPart } from "@ai-sdk/provider";
import { chatComplete, listModels, toUserMessage } from "./ai-providers";
import { getChatModel, AiNotConfiguredError, isModelId, __setModelFactoryForTests } from "./ai/models";

const originalFetch = global.fetch;

const USAGE = {
  inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 1, text: 1, reasoning: undefined },
};
const FINISH = { unified: "stop" as const, raw: undefined };

function apiError(statusCode: number, message = "provider said no") {
  return new APICallError({ message, url: "https://example.test", requestBodyValues: {}, statusCode });
}

function textModel(text: string) {
  return new MockLanguageModelV4({
    doGenerate: async () => ({ content: [{ type: "text", text }], finishReason: FINISH, usage: USAGE, warnings: [] }),
  });
}

function failingGenerateModel(err: unknown) {
  return new MockLanguageModelV4({
    doGenerate: async () => {
      throw err;
    },
  });
}

function streamModel(parts: LanguageModelV4StreamPart[]) {
  return new MockLanguageModelV4({
    doStream: async () => ({ stream: convertArrayToReadableStream(parts) }),
  });
}

const textParts = (...deltas: string[]): LanguageModelV4StreamPart[] => [
  { type: "stream-start", warnings: [] },
  { type: "text-start", id: "t1" },
  ...deltas.map((delta) => ({ type: "text-delta" as const, id: "t1", delta })),
  { type: "text-end", id: "t1" },
  { type: "finish", finishReason: FINISH, usage: USAGE },
];

/** Installs mock models: `groq` / `cerebras` keyed by provider, records which provider model ids were requested. */
function installModels(models: { groq?: MockLanguageModelV4; cerebras?: MockLanguageModelV4 }) {
  const requested: Array<[string, string]> = [];
  __setModelFactoryForTests((provider, providerModelId) => {
    requested.push([provider, providerModelId]);
    const m = models[provider];
    if (!m) throw new Error(`no mock for ${provider}`);
    return m;
  });
  return requested;
}

function clearKeys() {
  delete process.env.GROQ_API_KEY;
  delete process.env.CEREBRAS_API_KEY;
}

describe("listModels", () => {
  afterEach(clearKeys);

  it("marks models unavailable when no keys", () => {
    clearKeys();
    expect(listModels()).toHaveLength(2);
    expect(listModels().every((m) => m.available === false)).toBe(true);
  });

  it("marks models available when GROQ_API_KEY is set", () => {
    process.env.GROQ_API_KEY = "test-key";
    expect(listModels().every((m) => m.available === true)).toBe(true);
  });

  it("marks models available when only CEREBRAS_API_KEY is set", () => {
    process.env.CEREBRAS_API_KEY = "test-key";
    expect(listModels().every((m) => m.available === true)).toBe(true);
  });
});

describe("models", () => {
  afterEach(() => {
    clearKeys();
    __setModelFactoryForTests(null);
  });

  it("isModelId accepts only the two supported ids", () => {
    expect(isModelId("llama-3.1-8b-instant")).toBe(true);
    expect(isModelId("llama-3.3-70b-versatile")).toBe(true);
    expect(isModelId("gpt-4")).toBe(false);
    expect(isModelId(undefined)).toBe(false);
  });

  it("throws AiNotConfiguredError when no keys", () => {
    clearKeys();
    expect(() => getChatModel("llama-3.1-8b-instant")).toThrow(AiNotConfiguredError);
  });

  it("maps Groq ids to their Cerebras equivalents for the fallback", async () => {
    process.env.GROQ_API_KEY = "g";
    process.env.CEREBRAS_API_KEY = "c";
    const requested = installModels({ groq: failingGenerateModel(apiError(429)), cerebras: textModel("ok") });
    getChatModel("llama-3.1-8b-instant");
    getChatModel("llama-3.3-70b-versatile");
    expect(requested).toEqual([
      ["groq", "llama-3.1-8b-instant"],
      ["cerebras", "llama3.1-8b"],
      ["groq", "llama-3.3-70b-versatile"],
      ["cerebras", "gpt-oss-120b"],
    ]);
  });

  it("uses Cerebras alone when only CEREBRAS_API_KEY is set", async () => {
    process.env.CEREBRAS_API_KEY = "c";
    const requested = installModels({ cerebras: textModel("from cerebras") });
    const text = await chatComplete("llama-3.3-70b-versatile", [{ role: "user", content: "hi" }]);
    expect(text).toBe("from cerebras");
    expect(requested).toEqual([["cerebras", "gpt-oss-120b"]]);
  });
});

describe("chatComplete", () => {
  beforeEach(() => {
    process.env.GROQ_API_KEY = "g";
    process.env.CEREBRAS_API_KEY = "c";
  });
  afterEach(() => {
    clearKeys();
    __setModelFactoryForTests(null);
  });

  it("chatComplete returns text from the primary", async () => {
    const groq = textModel("The answer is 42.");
    const cerebras = textModel("unused");
    installModels({ groq, cerebras });
    const result = await chatComplete("llama-3.1-8b-instant", [{ role: "user", content: "hi" }]);
    expect(result).toBe("The answer is 42.");
    expect(cerebras.doGenerateCalls).toHaveLength(0);
  });

  it("falls back to the secondary when the primary throws before any output", async () => {
    const groq = failingGenerateModel(apiError(429, "rate limited"));
    const cerebras = textModel("Fallback answer.");
    installModels({ groq, cerebras });
    const result = await chatComplete("llama-3.1-8b-instant", [{ role: "user", content: "hi" }]);
    expect(result).toBe("Fallback answer.");
    expect(cerebras.doGenerateCalls).toHaveLength(1);
  });

  it("passes system, temperature, maxTokens and JSON mode through to the model", async () => {
    const groq = textModel('{"questions":[]}');
    installModels({ groq, cerebras: textModel("unused") });
    await chatComplete("llama-3.1-8b-instant", [{ role: "user", content: "hi" }], {
      system: "Be terse.",
      temperature: 0.6,
      maxTokens: 123,
      responseFormat: { type: "json_object" },
    });
    const call = groq.doGenerateCalls[0];
    expect(call.prompt[0]).toMatchObject({ role: "system", content: "Be terse." });
    expect(call.temperature).toBe(0.6);
    expect(call.maxOutputTokens).toBe(123);
    expect(call.responseFormat).toEqual({ type: "json" });
  });

  it("uses the default study-assistant system prompt and no JSON mode by default", async () => {
    const groq = textModel("plain");
    installModels({ groq, cerebras: textModel("unused") });
    await chatComplete("llama-3.1-8b-instant", [{ role: "user", content: "hi" }]);
    const call = groq.doGenerateCalls[0];
    expect(call.prompt[0]).toMatchObject({ role: "system" });
    expect(JSON.stringify(call.prompt[0])).toMatch(/study assistant/i);
    expect(call.responseFormat).toBeUndefined();
  });

  it("throws when the model returns an empty response", async () => {
    installModels({ groq: textModel(""), cerebras: textModel("unused") });
    await expect(chatComplete("llama-3.1-8b-instant", [{ role: "user", content: "hi" }])).rejects.toThrow(
      /empty response/i
    );
  });

  it("rejects an unknown model id", async () => {
    installModels({ groq: textModel("x"), cerebras: textModel("x") });
    await expect(chatComplete("gpt-4", [{ role: "user", content: "hi" }])).rejects.toThrow(/unknown model/i);
  });

  it("throws the not-configured message when no keys are set", async () => {
    clearKeys();
    await expect(chatComplete("llama-3.1-8b-instant", [{ role: "user", content: "hi" }])).rejects.toThrow(
      /isn't configured/i
    );
  });

  it("surfaces a friendly message, not the raw provider text, when every provider fails", async () => {
    installModels({
      groq: failingGenerateModel(apiError(401, "raw groq secret detail")),
      cerebras: failingGenerateModel(apiError(401, "raw cerebras secret detail")),
    });
    const err = await chatComplete("llama-3.1-8b-instant", [{ role: "user", content: "hi" }]).catch((e) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err.message).toMatch(/key was rejected/i);
    expect(err.message).not.toMatch(/raw .* secret detail/);
  });
});

describe("getChatModel streaming fallback", () => {
  beforeEach(() => {
    process.env.GROQ_API_KEY = "g";
    process.env.CEREBRAS_API_KEY = "c";
  });
  afterEach(() => {
    clearKeys();
    __setModelFactoryForTests(null);
  });

  async function collect(model: ReturnType<typeof getChatModel>) {
    const result = streamText({ model, prompt: "hi", maxRetries: 0 });
    let text = "";
    const errors: unknown[] = [];
    for await (const part of result.fullStream) {
      if (part.type === "text-delta") text += part.text;
      if (part.type === "error") errors.push(part.error);
    }
    return { text, errors };
  }

  it("stream fallback: primary error before first text delta → secondary text is streamed", async () => {
    const groq = streamModel([{ type: "stream-start", warnings: [] }, { type: "error", error: apiError(429) }]);
    const cerebras = streamModel(textParts("Hello", " world"));
    installModels({ groq, cerebras });
    const { text, errors } = await collect(getChatModel("llama-3.1-8b-instant"));
    expect(text).toBe("Hello world");
    expect(errors).toEqual([]);
    expect(cerebras.doStreamCalls).toHaveLength(1);
  });

  it("stream fallback: primary doStream throwing → secondary text is streamed", async () => {
    const groq = new MockLanguageModelV4({
      doStream: async () => {
        throw apiError(503);
      },
    });
    const cerebras = streamModel(textParts("Backup"));
    installModels({ groq, cerebras });
    const { text, errors } = await collect(getChatModel("llama-3.1-8b-instant"));
    expect(text).toBe("Backup");
    expect(errors).toEqual([]);
  });

  it("stream: error after first delta propagates (no fallback)", async () => {
    const groq = streamModel([
      { type: "stream-start", warnings: [] },
      { type: "text-start", id: "t1" },
      { type: "text-delta", id: "t1", delta: "Hi" },
      { type: "error", error: apiError(429) },
    ]);
    const cerebras = streamModel(textParts("SHOULD NOT APPEAR"));
    installModels({ groq, cerebras });
    const { text, errors } = await collect(getChatModel("llama-3.1-8b-instant"));
    expect(text).toBe("Hi");
    expect(errors).toHaveLength(1);
    expect(cerebras.doStreamCalls).toHaveLength(0);
  });

  it("stream: passes the primary through untouched when it succeeds", async () => {
    const groq = streamModel(textParts("All", " good"));
    const cerebras = streamModel(textParts("unused"));
    installModels({ groq, cerebras });
    const { text } = await collect(getChatModel("llama-3.1-8b-instant"));
    expect(text).toBe("All good");
    expect(cerebras.doStreamCalls).toHaveLength(0);
  });
});

describe("toUserMessage", () => {
  it('toUserMessage maps 429 → "The AI is busy right now…"', () => {
    expect(toUserMessage(apiError(429))).toBe(
      "The AI is busy right now (rate limit). Please wait a few seconds and try again."
    );
    expect(toUserMessage(Object.assign(new Error("x"), { status: 429 }))).toMatch(/^The AI is busy right now/);
    expect(toUserMessage(new Error("Rate limit reached for model"))).toMatch(/^The AI is busy right now/);
  });

  it("toUserMessage maps 401 → key rejected", () => {
    expect(toUserMessage(apiError(401))).toBe(
      "The AI API key was rejected. Check GROQ_API_KEY (and CEREBRAS_API_KEY) on the server."
    );
    expect(toUserMessage(apiError(403))).toMatch(/key was rejected/);
  });

  it("maps 404 / decommissioned → model unavailable", () => {
    expect(toUserMessage(apiError(404))).toBe(
      "That model isn't available right now. Try a different model from the dropdown."
    );
    expect(toUserMessage(apiError(400, "The model `x` has been decommissioned"))).toMatch(/model isn't available/);
  });

  it("unwraps AI SDK RetryError-style wrappers via lastError", () => {
    const wrapped = Object.assign(new Error("Failed after 3 attempts. Last error: raw"), {
      lastError: apiError(429),
    });
    expect(toUserMessage(wrapped)).toMatch(/^The AI is busy right now/);
  });

  it("passes our own configuration error through", () => {
    expect(toUserMessage(new AiNotConfiguredError())).toMatch(/isn't configured/);
  });

  it("never leaks unknown raw provider text", () => {
    const msg = toUserMessage(apiError(500, "upstream 10.0.0.5 exploded at line 42"));
    expect(msg).not.toMatch(/10\.0\.0\.5|exploded/);
    expect(msg.length).toBeGreaterThan(0);
  });
});

describe("chatStream", () => {
  beforeEach(() => {
    process.env.GROQ_API_KEY = "test-key";
    vi.resetModules();
  });

  afterEach(() => {
    delete process.env.GROQ_API_KEY;
    delete process.env.CEREBRAS_API_KEY;
    global.fetch = originalFetch;
    vi.useRealTimers();
  });

  it("streams SSE delta chunks and resolves to the full text", async () => {
    const sse =
      'data: {"choices":[{"delta":{"content":"Hello"}}]}\n\n' +
      'data: {"choices":[{"delta":{"content":" world"}}]}\n\n' +
      "data: [DONE]\n\n";
    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode(sse));
        controller.close();
      },
    });

    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      body: stream,
    }) as never;

    const { chatStream } = await import("./ai-providers");
    const chunks: string[] = [];
    const full = await chatStream(
      "llama-3.1-8b-instant",
      [{ role: "user", content: "hi" }],
      (delta) => chunks.push(delta),
      new AbortController().signal
    );

    expect(chunks).toEqual(["Hello", " world"]);
    expect(full).toBe("Hello world");
  });

  it("retries with backoff then throws a friendly message on a 429 with no Cerebras fallback configured", async () => {
    // sleep() is a genuine setTimeout-based promise, so the retry loop's exponential
    // backoff (1s, 2s, 4s, 8s = 15s total across MAX_RETRIES=4 retries) is virtualized
    // with fake timers instead of actually waiting in real time. fetch resolution itself
    // is a mocked promise, so vi.advanceTimersByTimeAsync's microtask flushing between
    // timer ticks is enough to drive it through without touching ai-providers.ts.
    vi.useFakeTimers();

    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 429,
      headers: { get: () => null },
      json: async () => ({ error: { message: "rate limited" } }),
    });
    global.fetch = fetchMock as never;

    const { chatStream } = await import("./ai-providers");
    const resultPromise = chatStream(
      "llama-3.1-8b-instant",
      [{ role: "user", content: "hi" }],
      () => {},
      new AbortController().signal
    );
    const assertion = expect(resultPromise).rejects.toThrow(/busy/i);

    // Advance through all 4 backoff delays (1000 + 2000 + 4000 + 8000ms).
    await vi.advanceTimersByTimeAsync(1000 + 2000 + 4000 + 8000);

    await assertion;
    // Initial attempt + 4 retries = 5 fetch calls.
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });

  it("falls back to Cerebras when Groq returns a 429 before any tokens have streamed", async () => {
    process.env.CEREBRAS_API_KEY = "test-key";
    vi.resetModules();

    const sse =
      'data: {"choices":[{"delta":{"content":"Hello"}}]}\n\n' +
      'data: {"choices":[{"delta":{"content":" world"}}]}\n\n' +
      "data: [DONE]\n\n";
    const encoder = new TextEncoder();

    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (String(url).includes("groq.com")) {
        return {
          ok: false,
          status: 429,
          headers: { get: () => null },
          json: async () => ({ error: { message: "rate limited" } }),
        };
      }
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(encoder.encode(sse));
          controller.close();
        },
      });
      return { ok: true, body: stream };
    });
    global.fetch = fetchMock as never;

    const { chatStream } = await import("./ai-providers");
    const chunks: string[] = [];
    const full = await chatStream(
      "llama-3.1-8b-instant",
      [{ role: "user", content: "hi" }],
      (delta) => chunks.push(delta),
      new AbortController().signal
    );

    expect(full).toBe("Hello world");
    expect(chunks).toEqual(["Hello", " world"]);
    // Groq's 429 is the last-attempt-in-provider (no retry, since Groq isn't the last
    // provider), then a single successful Cerebras call — 2 fetches total.
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][0]).toContain("groq.com");
    expect(fetchMock.mock.calls[1][0]).toContain("cerebras.ai");
  });

  it("does not fall back to a second provider once tokens have already streamed", async () => {
    process.env.CEREBRAS_API_KEY = "test-key";
    vi.resetModules();

    const encoder = new TextEncoder();
    let pulls = 0;
    const erroringStream = new ReadableStream({
      pull(controller) {
        pulls++;
        if (pulls === 1) {
          controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"Hi"}}]}\n\n'));
          return;
        }
        controller.error(Object.assign(new Error("rate limit exceeded"), { status: 429 }));
      },
    });

    const fetchMock = vi.fn().mockResolvedValue({ ok: true, body: erroringStream });
    global.fetch = fetchMock as never;

    const { chatStream } = await import("./ai-providers");
    const chunks: string[] = [];
    await expect(
      chatStream(
        "llama-3.1-8b-instant",
        [{ role: "user", content: "hi" }],
        (delta) => chunks.push(delta),
        new AbortController().signal
      )
    ).rejects.toThrow(/rate limit exceeded/i);

    // Tokens already streamed before the mid-stream error, so chatStream must not retry
    // with the second (Cerebras) provider — that would duplicate/restart output.
    expect(chunks).toEqual(["Hi"]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("resolves with partial text when the stream is aborted mid-response", async () => {
    const encoder = new TextEncoder();
    const abortError = Object.assign(new Error("The operation was aborted."), { name: "AbortError" });
    let pulls = 0;
    const abortingStream = new ReadableStream({
      pull(controller) {
        pulls++;
        if (pulls === 1) {
          controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"Partial"}}]}\n\n'));
          return;
        }
        controller.error(abortError);
      },
    });

    global.fetch = vi.fn().mockResolvedValue({ ok: true, body: abortingStream }) as never;

    const { chatStream } = await import("./ai-providers");
    const chunks: string[] = [];
    const full = await chatStream(
      "llama-3.1-8b-instant",
      [{ role: "user", content: "hi" }],
      (delta) => chunks.push(delta),
      new AbortController().signal
    );

    expect(full).toBe("Partial");
    expect(chunks).toEqual(["Partial"]);
  });
});
