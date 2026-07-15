import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const originalFetch = global.fetch;

describe("listModels", () => {
  afterEach(() => {
    delete process.env.GROQ_API_KEY;
    delete process.env.CEREBRAS_API_KEY;
  });

  it("marks models unavailable when no provider key is configured", async () => {
    const { listModels } = await import("./ai-providers");
    const models = listModels();
    expect(models.every((m) => m.available === false)).toBe(true);
  });

  it("marks models available when GROQ_API_KEY is set", async () => {
    process.env.GROQ_API_KEY = "test-key";
    vi.resetModules();
    const { listModels } = await import("./ai-providers");
    const models = listModels();
    expect(models.every((m) => m.available === true)).toBe(true);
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

describe("chatComplete", () => {
  beforeEach(() => {
    process.env.GROQ_API_KEY = "test-key";
    vi.resetModules();
  });

  afterEach(() => {
    delete process.env.GROQ_API_KEY;
    global.fetch = originalFetch;
  });

  it("returns the full text from a non-streaming completion", async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ choices: [{ message: { content: "The answer is 42." } }] }),
    }) as never;

    const { chatComplete } = await import("./ai-providers");
    const result = await chatComplete("llama-3.1-8b-instant", [{ role: "user", content: "hi" }]);
    expect(result).toBe("The answer is 42.");
  });

  it("throws when the model returns an empty response", async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ choices: [{ message: { content: "" } }] }),
    }) as never;

    const { chatComplete } = await import("./ai-providers");
    await expect(
      chatComplete("llama-3.1-8b-instant", [{ role: "user", content: "hi" }])
    ).rejects.toThrow(/empty response/i);
  });

  it("falls back to Cerebras on a Groq quota error", async () => {
    process.env.CEREBRAS_API_KEY = "test-cerebras-key";
    vi.resetModules();
    const fetchMock = vi.fn();
    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 429,
      headers: { get: () => null },
      json: async () => ({ error: { message: "rate limited" } }),
    });
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ choices: [{ message: { content: "Fallback answer." } }] }),
    });
    global.fetch = fetchMock as never;

    const { chatComplete } = await import("./ai-providers");
    const result = await chatComplete("llama-3.1-8b-instant", [{ role: "user", content: "hi" }]);
    expect(result).toBe("Fallback answer.");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    delete process.env.CEREBRAS_API_KEY;
  });

  it("passes responseFormat through to the request body when provided", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ choices: [{ message: { content: '{"questions":[]}' } }] }),
    });
    global.fetch = fetchMock as never;

    const { chatComplete } = await import("./ai-providers");
    await chatComplete("llama-3.1-8b-instant", [{ role: "user", content: "hi" }], {
      responseFormat: { type: "json_object" },
    });

    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.response_format).toEqual({ type: "json_object" });
  });
});
