import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { streamText, APICallError, RetryError } from "ai";
import { MockLanguageModelV4, convertArrayToReadableStream } from "ai/test";
import type { LanguageModelV4StreamPart } from "@ai-sdk/provider";
import { chatComplete, listModels, toUserMessage } from "./ai-providers";
import { allowanceErrorOf } from "./usage/types";
import {
  getChatModel,
  AiNotConfiguredError,
  isModelId,
  ROUTER_MODEL_ID,
  __setModelFactoryForTests,
  type ProviderName,
} from "./ai/models";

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

/** Installs mock models: `groq` / `cloudflare` keyed by provider, records which provider model ids were requested. */
function installModels(models: Partial<Record<ProviderName, MockLanguageModelV4>>) {
  const requested: Array<[string, string]> = [];
  __setModelFactoryForTests((provider, providerModelId) => {
    requested.push([provider, providerModelId]);
    const m = models[provider];
    if (!m) throw new Error(`no mock for ${provider}`);
    return m;
  });
  return requested;
}

function setCloudflare() {
  process.env.CLOUDFLARE_ACCOUNT_ID = "acc";
  process.env.CLOUDFLARE_API_TOKEN = "c";
}

function clearCloudflare() {
  delete process.env.CLOUDFLARE_ACCOUNT_ID;
  delete process.env.CLOUDFLARE_API_TOKEN;
}

function clearKeys() {
  delete process.env.GROQ_API_KEY;
  delete process.env.GOOGLE_GENERATIVE_AI_API_KEY;
  delete process.env.GEMINI_FALLBACK_MODEL;
  clearCloudflare();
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

  it("marks models available when only the Cloudflare account id and token are set", () => {
    setCloudflare();
    expect(listModels().every((m) => m.available === true)).toBe(true);
  });

  it("marks models available when only the Gemini key is set", () => {
    process.env.GOOGLE_GENERATIVE_AI_API_KEY = "test-key";
    expect(listModels().every((m) => m.available === true)).toBe(true);
  });
});

describe("models", () => {
  afterEach(() => {
    clearKeys();
    __setModelFactoryForTests(null);
  });

  it("isModelId accepts only the two supported ids (retired ids are not valid ids)", () => {
    expect(isModelId("qwen-3.8-27b")).toBe(true);
    expect(isModelId("gpt-oss-120b")).toBe(true);
    expect(isModelId("gpt-4")).toBe(false);
    expect(isModelId(undefined)).toBe(false);
  });

  it("throws AiNotConfiguredError when no keys", () => {
    clearKeys();
    expect(() => getChatModel("qwen-3.8-27b")).toThrow(AiNotConfiguredError);
  });

  it("maps Groq ids to their Cloudflare equivalents for the fallback", async () => {
    process.env.GROQ_API_KEY = "g";
    setCloudflare();
    const requested = installModels({ groq: failingGenerateModel(apiError(429)), cloudflare: textModel("ok") });
    getChatModel("qwen-3.8-27b");
    getChatModel("gpt-oss-120b");
    expect(requested).toEqual([
      ["groq", "qwen/qwen3.8-27b"],
      ["cloudflare", "@cf/qwen/qwen3.8-27b"],
      ["groq", "openai/gpt-oss-120b"],
      ["cloudflare", "@cf/openai/gpt-oss-120b"],
    ]);
  });

  it("uses Cloudflare alone when only the Cloudflare credentials are set", async () => {
    setCloudflare();
    const requested = installModels({ cloudflare: textModel("from cloudflare") });
    const text = await chatComplete("gpt-oss-120b", [{ role: "user", content: "hi" }]);
    expect(text).toBe("from cloudflare");
    expect(requested).toEqual([["cloudflare", "@cf/openai/gpt-oss-120b"]]);
  });
});

describe("chatComplete", () => {
  beforeEach(() => {
    process.env.GROQ_API_KEY = "g";
    setCloudflare();
  });
  afterEach(() => {
    clearKeys();
    __setModelFactoryForTests(null);
  });

  it("chatComplete returns text from the primary", async () => {
    const groq = textModel("The answer is 42.");
    const cloudflare = textModel("unused");
    installModels({ groq, cloudflare });
    const result = await chatComplete("qwen-3.8-27b", [{ role: "user", content: "hi" }]);
    expect(result).toBe("The answer is 42.");
    expect(cloudflare.doGenerateCalls).toHaveLength(0);
  });

  it("falls back to the secondary when the primary throws before any output", async () => {
    const groq = failingGenerateModel(apiError(429, "rate limited"));
    const cloudflare = textModel("Fallback answer.");
    installModels({ groq, cloudflare });
    const result = await chatComplete("qwen-3.8-27b", [{ role: "user", content: "hi" }]);
    expect(result).toBe("Fallback answer.");
    expect(cloudflare.doGenerateCalls).toHaveLength(1);
  });

  it("passes system, temperature, maxTokens and JSON mode through to the model", async () => {
    const groq = textModel('{"questions":[]}');
    installModels({ groq, cloudflare: textModel("unused") });
    await chatComplete("qwen-3.8-27b", [{ role: "user", content: "hi" }], {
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
    installModels({ groq, cloudflare: textModel("unused") });
    await chatComplete("qwen-3.8-27b", [{ role: "user", content: "hi" }]);
    const call = groq.doGenerateCalls[0];
    expect(call.prompt[0]).toMatchObject({ role: "system" });
    expect(JSON.stringify(call.prompt[0])).toMatch(/study assistant/i);
    expect(call.responseFormat).toBeUndefined();
  });

  it("throws when the model returns an empty response", async () => {
    installModels({ groq: textModel(""), cloudflare: textModel("unused") });
    await expect(chatComplete("qwen-3.8-27b", [{ role: "user", content: "hi" }])).rejects.toThrow(
      /empty response/i
    );
  });

  it("rejects an unknown model id", async () => {
    installModels({ groq: textModel("x"), cloudflare: textModel("x") });
    await expect(chatComplete("gpt-4", [{ role: "user", content: "hi" }])).rejects.toThrow(/unknown model/i);
  });

  it("throws the not-configured message when no keys are set", async () => {
    clearKeys();
    await expect(chatComplete("qwen-3.8-27b", [{ role: "user", content: "hi" }])).rejects.toThrow(
      /isn't configured/i
    );
  });

  it("surfaces a friendly message, not the raw provider text, when every provider fails", async () => {
    installModels({
      groq: failingGenerateModel(apiError(401, "raw groq secret detail")),
      cloudflare: failingGenerateModel(apiError(401, "raw cloudflare secret detail")),
    });
    const err = await chatComplete("qwen-3.8-27b", [{ role: "user", content: "hi" }]).catch((e) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err.message).toMatch(/key was rejected/i);
    expect(err.message).not.toMatch(/raw .* secret detail/);
  });

  /** A TokenMeter whose reservations are recorded; `room` false refuses them. */
  function testMeter(room = true) {
    const lease = { reserved: 0, commit: vi.fn(async () => null), release: vi.fn(async () => {}) };
    const usage = { modelId: "qwen-3.8-27b" as const, label: "Qwen (fast responses)", used: 50_000, allowance: 50_000, resetAt: "2099-01-01T00:00:00.000Z" };
    const reserve = vi.fn(async (estimate: number) =>
      room ? { ok: true as const, lease: { ...lease, reserved: estimate }, usage } : { ok: false as const, usage },
    );
    return { meter: { reserve }, reserve, lease };
  }

  it("meter: reserves an upper bound (prompt UTF-8 bytes / 3 + maxTokens) before the call, then commits the answering provider's totalTokens", async () => {
    const groq = failingGenerateModel(apiError(429, "rate limited"));
    const cloudflare = new MockLanguageModelV4({
      doGenerate: async () => ({
        content: [{ type: "text", text: "Fallback answer." }],
        finishReason: FINISH,
        usage: {
          inputTokens: { total: 700, noCache: 700, cacheRead: undefined, cacheWrite: undefined },
          outputTokens: { total: 300, text: 100, reasoning: 200 },
        },
        warnings: [],
      }),
    });
    installModels({ groq, cloudflare });
    const { meter, reserve, lease } = testMeter();
    await chatComplete("qwen-3.8-27b", [{ role: "user", content: "x".repeat(400) }], { system: "y".repeat(400), maxTokens: 350, meter });
    expect(reserve).toHaveBeenCalledWith(Math.ceil(800 / 3) + 350);
    // The reserved output part is the cap actually sent.
    expect(cloudflare.doGenerateCalls[0].maxOutputTokens).toBe(350);
    expect(lease.commit).toHaveBeenCalledWith(1000);
    expect(lease.release).not.toHaveBeenCalled();
  });

  it("without maxTokens: 4096 is both the reserved output part and the cap sent (never the provider's default)", async () => {
    const groq = textModel("ok");
    installModels({ groq, cloudflare: textModel("unused") });
    const { meter, reserve } = testMeter();
    await chatComplete("qwen-3.8-27b", [{ role: "user", content: "hi" }], { system: "s", meter });
    expect(reserve).toHaveBeenCalledWith(1 + 4096);
    expect(groq.doGenerateCalls[0].maxOutputTokens).toBe(4096);
  });

  it("every call sends a finite output cap equal to the reserved output part, metered or not", async () => {
    for (const maxTokens of [undefined, 1, 350, 2600]) {
      const groq = textModel("ok");
      installModels({ groq, cloudflare: textModel("unused") });
      const { meter, reserve } = testMeter();
      await chatComplete("qwen-3.8-27b", [{ role: "user", content: "abc" }], { system: "s", maxTokens, meter });
      const cap = groq.doGenerateCalls[0].maxOutputTokens;
      expect(Number.isFinite(cap)).toBe(true);
      expect(reserve.mock.calls[0][0] - Math.ceil(4 / 3)).toBe(cap);

      const plain = textModel("ok");
      installModels({ groq: plain, cloudflare: textModel("unused") });
      await chatComplete("qwen-3.8-27b", [{ role: "user", content: "abc" }], { maxTokens });
      expect(plain.doGenerateCalls[0].maxOutputTokens).toBe(maxTokens ?? 4096);
    }
  });

  it("an Urdu prompt is bounded by its UTF-8 bytes / 3 (2 bytes per letter), not chars / 4", async () => {
    installModels({ groq: textModel("ok"), cloudflare: textModel("unused") });
    const { meter, reserve } = testMeter();
    // "\u0645\u0627\u0626\u0679\u0648\u0633\u0633" (mitosis) x 40 = 280 letters = 560 bytes
    const urdu = "\u0645\u0627\u0626\u0679\u0648\u0633\u0633".repeat(40);
    await chatComplete("qwen-3.8-27b", [{ role: "user", content: urdu }], { system: "s", maxTokens: 100, meter });
    expect(reserve).toHaveBeenCalledWith(Math.ceil((1 + 560) / 3) + 100);
    expect(Math.ceil((1 + 560) / 3)).toBeGreaterThan(Math.ceil((1 + 280) / 4) * 2);
  });

  it("meter: a refused reservation throws the allowance message before any provider call", async () => {
    const groq = textModel("never");
    installModels({ groq, cloudflare: textModel("unused") });
    const { meter } = testMeter(false);
    const err = await chatComplete("qwen-3.8-27b", [{ role: "user", content: "hi" }], { meter }).catch((e) => e);
    expect(err.message).toBe("You've used today's allowance for Qwen (fast responses).");
    expect(allowanceErrorOf(err)).not.toBeNull();
    expect(groq.doGenerateCalls).toHaveLength(0);
  });

  it("meter: an empty answer is still committed; every provider failing releases the reservation", async () => {
    let t = testMeter();
    installModels({ groq: textModel(""), cloudflare: textModel("unused") });
    await expect(chatComplete("qwen-3.8-27b", [{ role: "user", content: "hi" }], { meter: t.meter })).rejects.toThrow();
    expect(t.lease.commit).toHaveBeenCalledWith(2);

    t = testMeter();
    installModels({ groq: failingGenerateModel(apiError(500)), cloudflare: failingGenerateModel(apiError(500)) });
    await expect(chatComplete("qwen-3.8-27b", [{ role: "user", content: "hi" }], { meter: t.meter })).rejects.toThrow();
    expect(t.lease.release).toHaveBeenCalled();
    expect(t.lease.commit).not.toHaveBeenCalled();
  });
});

describe("getChatModel streaming fallback", () => {
  beforeEach(() => {
    process.env.GROQ_API_KEY = "g";
    setCloudflare();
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
    const cloudflare = streamModel(textParts("Hello", " world"));
    installModels({ groq, cloudflare });
    const { text, errors } = await collect(getChatModel("qwen-3.8-27b"));
    expect(text).toBe("Hello world");
    expect(errors).toEqual([]);
    expect(cloudflare.doStreamCalls).toHaveLength(1);
  });

  it("stream fallback: primary doStream throwing → secondary text is streamed", async () => {
    const groq = new MockLanguageModelV4({
      doStream: async () => {
        throw apiError(503);
      },
    });
    const cloudflare = streamModel(textParts("Backup"));
    installModels({ groq, cloudflare });
    const { text, errors } = await collect(getChatModel("qwen-3.8-27b"));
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
    const cloudflare = streamModel(textParts("SHOULD NOT APPEAR"));
    installModels({ groq, cloudflare });
    const { text, errors } = await collect(getChatModel("qwen-3.8-27b"));
    expect(text).toBe("Hi");
    expect(errors).toHaveLength(1);
    expect(cloudflare.doStreamCalls).toHaveLength(0);
  });

  it("stream: passes the primary through untouched when it succeeds", async () => {
    const groq = streamModel(textParts("All", " good"));
    const cloudflare = streamModel(textParts("unused"));
    installModels({ groq, cloudflare });
    const { text } = await collect(getChatModel("qwen-3.8-27b"));
    expect(text).toBe("All good");
    expect(cloudflare.doStreamCalls).toHaveLength(0);
  });
});

describe("fallback hardening", () => {
  const PARAMS = { prompt: [{ role: "user" as const, content: [{ type: "text" as const, text: "hi" }] }] };
  beforeEach(() => {
    process.env.GROQ_API_KEY = "g";
    setCloudflare();
  });
  afterEach(() => {
    clearKeys();
    __setModelFactoryForTests(null);
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("logs provider and statusCode (no message text) when the fallback triggers", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    installModels({ groq: failingGenerateModel(apiError(429, "secret message text")), cloudflare: textModel("ok") });
    await getChatModel("qwen-3.8-27b").doGenerate(PARAMS);
    expect(warn).toHaveBeenCalledWith("[ai] fallback", { from: "groq", to: "cloudflare", statusCode: 429 });
    expect(JSON.stringify(warn.mock.calls)).not.toContain("secret message text");
  });

  it("generate: an aborted signal does not trigger the fallback", async () => {
    const ac = new AbortController();
    ac.abort();
    const cloudflare = textModel("unused");
    installModels({ groq: failingGenerateModel(new Error("aborted")), cloudflare });
    await expect(
      getChatModel("qwen-3.8-27b").doGenerate({ ...PARAMS, abortSignal: ac.signal })
    ).rejects.toThrow("aborted");
    expect(cloudflare.doGenerateCalls).toHaveLength(0);
  });

  it("stream: an aborted signal does not trigger the fallback", async () => {
    const ac = new AbortController();
    ac.abort();
    const cloudflare = streamModel(textParts("unused"));
    installModels({
      groq: streamModel([{ type: "stream-start", warnings: [] }, { type: "error", error: new Error("aborted") }]),
      cloudflare,
    });
    const { stream } = await getChatModel("qwen-3.8-27b").doStream({ ...PARAMS, abortSignal: ac.signal });
    const types: string[] = [];
    const reader = stream.getReader();
    for (;;) {
      const r = await reader.read();
      if (r.done) break;
      types.push(r.value.type);
    }
    expect(types).toContain("error");
    expect(cloudflare.doStreamCalls).toHaveLength(0);
  });

  it("stream: the abandoned primary reader is cancelled when falling back", async () => {
    const cancel = vi.fn();
    const primary = new MockLanguageModelV4({
      doStream: async () => ({
        stream: new ReadableStream<LanguageModelV4StreamPart>({
          start(c) {
            c.enqueue({ type: "stream-start", warnings: [] });
            c.enqueue({ type: "error", error: apiError(503) });
          },
          cancel,
        }),
      }),
    });
    const cloudflare = streamModel(textParts("Backup"));
    installModels({ groq: primary, cloudflare });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await getChatModel("qwen-3.8-27b").doStream(PARAMS);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(cloudflare.doStreamCalls).toHaveLength(1);
  });

  it("stream: a downstream cancel is forwarded to the primary stream", async () => {
    const cancel = vi.fn();
    const primary = new MockLanguageModelV4({
      doStream: async () => ({
        stream: new ReadableStream<LanguageModelV4StreamPart>({
          start(c) {
            c.enqueue({ type: "stream-start", warnings: [] });
            c.enqueue({ type: "text-start", id: "t1" });
          },
          cancel,
        }),
      }),
    });
    installModels({ groq: primary, cloudflare: streamModel(textParts("unused")) });
    const { stream } = await getChatModel("qwen-3.8-27b").doStream(PARAMS);
    const reader = stream.getReader();
    await reader.read();
    await reader.cancel("user left");
    expect(cancel).toHaveBeenCalledWith("user left");
  });

  it("chatComplete JSON mode reaches the Cloudflare fallback model call", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const cloudflare = textModel("{}");
    installModels({ groq: failingGenerateModel(apiError(429)), cloudflare });
    await chatComplete("qwen-3.8-27b", [{ role: "user", content: "hi" }], {
      responseFormat: { type: "json_object" },
    });
    expect(cloudflare.doGenerateCalls[0].responseFormat).toEqual({ type: "json" });
  });

  it("chatComplete re-runs the chain only once (the chain-level retry; the SDK's own retries never re-run it)", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const groq = failingGenerateModel(apiError(503));
    const cloudflare = failingGenerateModel(apiError(503));
    installModels({ groq, cloudflare });
    const p = chatComplete("qwen-3.8-27b", [{ role: "user", content: "hi" }]).catch((e) => e);
    await vi.advanceTimersByTimeAsync(60_000);
    await p;
    expect(groq.doGenerateCalls).toHaveLength(2);
    expect(cloudflare.doGenerateCalls).toHaveLength(2);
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
      "The AI API key was rejected. Check the AI provider keys on the server."
    );
    expect(toUserMessage(apiError(403))).toMatch(/key was rejected/);
  });

  it("maps 404 / decommissioned → model unavailable", () => {
    expect(toUserMessage(apiError(404))).toBe(
      "That model isn't available right now. Try a different model from the dropdown."
    );
    expect(toUserMessage(apiError(400, "The model `x` has been decommissioned"))).toMatch(/model isn't available/);
  });

  it("unwraps a real AI SDK RetryError via lastError", () => {
    const wrapped = new RetryError({
      message: "Failed after 2 attempts. Last error: raw",
      reason: "maxRetriesExceeded",
      errors: [apiError(500), apiError(429)],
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

describe("model rollout (picker ids, labels, providers, reasoning effort)", () => {
  afterEach(() => {
    clearKeys();
    __setModelFactoryForTests(null);
  });
  const call = { prompt: [{ role: "user" as const, content: [{ type: "text" as const, text: "hi" }] }] };

  it("listModels exposes plain-language labels and helper lines, no technical names", () => {
    const models = listModels();
    expect(models.map((m) => [m.id, m.label, m.description])).toEqual([
      ["qwen-3.8-27b", "Qwen (fast responses)", "Quick answers for everyday questions"],
      ["gpt-oss-120b", "GPT (deeper analysis)", "Slower, more thorough explanations"],
    ]);
    expect(models.some((m) => /\d+b|llama|oss/i.test(m.label))).toBe(false);
  });

  it("retired ids alias to the default for chatComplete callers", async () => {
    process.env.GROQ_API_KEY = "g";
    const requested = installModels({ groq: textModel("ok") });
    await expect(chatComplete("llama-3.3-70b-versatile", [{ role: "user", content: "hi" }])).resolves.toBe("ok");
    expect(requested).toEqual([["groq", "qwen/qwen3.8-27b"]]);
  });

  it("router uses openai/gpt-oss-20b on Groq with no Cloudflare fallback", () => {
    process.env.GROQ_API_KEY = "g";
    setCloudflare();
    const requested = installModels({ groq: textModel("ok"), cloudflare: textModel("ok") });
    getChatModel(ROUTER_MODEL_ID);
    expect(requested).toEqual([["groq", "openai/gpt-oss-20b"]]);
  });

  it("sends reasoningEffort low to GPT-OSS on Groq and Cloudflare, never to Qwen on Groq", async () => {
    process.env.GROQ_API_KEY = "g";
    setCloudflare();
    const groq = failingGenerateModel(apiError(500));
    const cloudflare = textModel("ok");
    installModels({ groq, cloudflare });
    await getChatModel("gpt-oss-120b").doGenerate(call);
    expect(groq.doGenerateCalls[0].providerOptions).toMatchObject({ groq: { reasoningEffort: "low" } });
    expect(cloudflare.doGenerateCalls[0].providerOptions).toMatchObject({ cloudflare: { reasoningEffort: "low" } });

    const qGroq = textModel("ok");
    installModels({ groq: qGroq });
    clearCloudflare();
    await getChatModel("qwen-3.8-27b").doGenerate(call);
    expect(JSON.stringify(qGroq.doGenerateCalls[0].providerOptions ?? {})).not.toContain("reasoningEffort");
  });
});
