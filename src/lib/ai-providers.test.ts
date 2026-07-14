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
    global.fetch = originalFetch;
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

  it(
    "throws a friendly message on a 429 with no Cerebras fallback configured",
    async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 429,
        headers: { get: () => null },
        json: async () => ({ error: { message: "rate limited" } }),
      }) as never;

      const { chatStream } = await import("./ai-providers");
      await expect(
        chatStream("llama-3.1-8b-instant", [{ role: "user", content: "hi" }], () => {}, new AbortController().signal)
      ).rejects.toThrow(/busy/i);
    },
    // The 429 is retried with real exponential backoff (up to 4 retries, capped at 20s
    // per attempt) since this is the only/last configured provider with no fallback to
    // switch to — that retry loop takes real wall-clock time, so this test needs a
    // longer-than-default timeout rather than a faster (and less faithful) mock.
    20000
  );
});
