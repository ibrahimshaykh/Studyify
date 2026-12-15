import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { streamText, APICallError } from "ai";
import { MockLanguageModelV4, convertArrayToReadableStream } from "ai/test";
import type { LanguageModelV4, LanguageModelV4StreamPart } from "@ai-sdk/provider";
import { chatComplete, toUserMessage } from "../ai-providers";
import {
  getChatModel,
  AiChainError,
  AiNotConfiguredError,
  isAiConfigured,
  ROUTER_MODEL_ID,
  __setModelFactoryForTests,
  type ProviderName,
} from "./models";

const USAGE = {
  inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 1, text: 1, reasoning: undefined },
};
const FINISH = { unified: "stop" as const, raw: undefined };
const BLOCKED = { unified: "content-filter" as const, raw: "SAFETY" };
const CALL = { prompt: [{ role: "user" as const, content: [{ type: "text" as const, text: "hi" }] }] };

function apiError(statusCode: number, message = "provider said no", responseBody?: string, responseHeaders?: Record<string, string>) {
  return new APICallError({ message, url: "https://example.test", requestBodyValues: {}, statusCode, responseBody, responseHeaders });
}

/** A 429 whose reset headers say it resets in `seconds`. */
const limited = (seconds: number, header = "retry-after") => apiError(429, "limited", undefined, { [header]: String(seconds) });

const geminiLimited = (delay: string) =>
  apiError(
    429,
    "Quota exceeded",
    JSON.stringify({
      error: {
        code: 429,
        message: "Quota exceeded",
        status: "RESOURCE_EXHAUSTED",
        details: [{ "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: delay }],
      },
    }),
  );

const textModel = (text: string) =>
  new MockLanguageModelV4({
    doGenerate: async () => ({ content: [{ type: "text", text }], finishReason: FINISH, usage: USAGE, warnings: [] }),
  });

const failing = (err: unknown) =>
  new MockLanguageModelV4({
    doGenerate: async () => {
      throw err;
    },
    doStream: async () => {
      throw err;
    },
  });

const blockedModel = () =>
  new MockLanguageModelV4({
    doGenerate: async () => ({ content: [], finishReason: BLOCKED, usage: USAGE, warnings: [] }),
  });

const streamModel = (parts: LanguageModelV4StreamPart[]) =>
  new MockLanguageModelV4({ doStream: async () => ({ stream: convertArrayToReadableStream(parts) }) });

const textParts = (...deltas: string[]): LanguageModelV4StreamPart[] => [
  { type: "stream-start", warnings: [] },
  { type: "text-start", id: "t1" },
  ...deltas.map((delta) => ({ type: "text-delta" as const, id: "t1", delta })),
  { type: "text-end", id: "t1" },
  { type: "finish", finishReason: FINISH, usage: USAGE },
];

type Mocks = Partial<Record<ProviderName, MockLanguageModelV4>>;

/** Installs mock provider models; returns the [provider, providerModelId] pairs requested from the factory. */
function install(models: Mocks) {
  const requested: Array<[ProviderName, string]> = [];
  __setModelFactoryForTests((provider, providerModelId) => {
    requested.push([provider, providerModelId]);
    const m = models[provider];
    if (!m) throw new Error(`no mock for ${provider}`);
    return m;
  });
  return requested;
}

function setAllKeys() {
  process.env.GROQ_API_KEY = "g";
  process.env.CLOUDFLARE_ACCOUNT_ID = "acc-123";
  process.env.CLOUDFLARE_API_TOKEN = "cf-token";
  process.env.GOOGLE_GENERATIVE_AI_API_KEY = "gm";
}

function clearKeys() {
  for (const k of [
    "GROQ_API_KEY",
    "CLOUDFLARE_ACCOUNT_ID",
    "CLOUDFLARE_API_TOKEN",
    "GOOGLE_GENERATIVE_AI_API_KEY",
    "GEMINI_FALLBACK_MODEL",
  ]) {
    delete process.env[k];
  }
}

async function collect(model: LanguageModelV4) {
  const result = streamText({ model, prompt: "hi", maxRetries: 0 });
  let text = "";
  const errors: unknown[] = [];
  for await (const part of result.fullStream) {
    if (part.type === "text-delta") text += part.text;
    if (part.type === "error") errors.push(part.error);
  }
  return { text, errors };
}

let warn: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  clearKeys();
  setAllKeys();
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  clearKeys();
  __setModelFactoryForTests(null);
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("three-provider chain: order and ids", () => {
  it("Qwen: Groq -> Cloudflare -> Gemini Flash Lite, with the right provider ids", () => {
    const requested = install({ groq: textModel("a"), cloudflare: textModel("b"), gemini: textModel("c") });
    getChatModel("qwen-3.8-27b");
    expect(requested).toEqual([
      ["groq", "qwen/qwen3.8-27b"],
      ["cloudflare", "@cf/qwen/qwen3.8-27b"],
      ["gemini", "gemini-3.5-flash-lite"],
    ]);
  });

  it("GPT: Groq -> Cloudflare -> the same Gemini Flash Lite id", () => {
    const requested = install({ groq: textModel("a"), cloudflare: textModel("b"), gemini: textModel("c") });
    getChatModel("gpt-oss-120b");
    expect(requested).toEqual([
      ["groq", "openai/gpt-oss-120b"],
      ["cloudflare", "@cf/openai/gpt-oss-120b"],
      ["gemini", "gemini-3.5-flash-lite"],
    ]);
  });

  it("GEMINI_FALLBACK_MODEL overrides the Gemini id for both chains", () => {
    process.env.GEMINI_FALLBACK_MODEL = "gemini-9-test";
    const requested = install({ groq: textModel("a"), cloudflare: textModel("b"), gemini: textModel("c") });
    getChatModel("qwen-3.8-27b");
    getChatModel("gpt-oss-120b");
    expect(requested.filter(([p]) => p === "gemini").map(([, id]) => id)).toEqual(["gemini-9-test", "gemini-9-test"]);
  });

  it("router stays Groq-only (no Cloudflare or Gemini fallback)", () => {
    const requested = install({ groq: textModel("a"), cloudflare: textModel("b"), gemini: textModel("c") });
    getChatModel(ROUTER_MODEL_ID);
    expect(requested).toEqual([["groq", "openai/gpt-oss-20b"]]);
  });

  it("router without a Groq key is not configured (router failures degrade to search)", () => {
    delete process.env.GROQ_API_KEY;
    install({ cloudflare: textModel("b"), gemini: textModel("c") });
    expect(() => getChatModel(ROUTER_MODEL_ID)).toThrow(AiNotConfiguredError);
  });

  it("missing Cloudflare credentials -> Groq then Gemini", async () => {
    delete process.env.CLOUDFLARE_API_TOKEN; // account id alone is not enough
    const gemini = textModel("from gemini");
    const requested = install({ groq: failing(apiError(429)), gemini });
    const r = await getChatModel("qwen-3.8-27b").doGenerate(CALL);
    expect(requested.map(([p]) => p)).toEqual(["groq", "gemini"]);
    expect(r.content).toEqual([{ type: "text", text: "from gemini" }]);
  });

  it("each provider alone is enough to be configured; none -> not configured", () => {
    clearKeys();
    expect(isAiConfigured()).toBe(false);
    expect(() => getChatModel("qwen-3.8-27b")).toThrow(AiNotConfiguredError);
    process.env.CLOUDFLARE_ACCOUNT_ID = "acc";
    expect(isAiConfigured()).toBe(false);
    process.env.CLOUDFLARE_API_TOKEN = "tok";
    expect(isAiConfigured()).toBe(true);
    clearKeys();
    process.env.GOOGLE_GENERATIVE_AI_API_KEY = "gm";
    expect(isAiConfigured()).toBe(true);
  });
});

describe("three-provider chain: falling back", () => {
  it("primary ok -> no fallback", async () => {
    const cloudflare = textModel("unused");
    const gemini = textModel("unused");
    install({ groq: textModel("groq answer"), cloudflare, gemini });
    const r = await getChatModel("qwen-3.8-27b").doGenerate(CALL);
    expect(r.content).toEqual([{ type: "text", text: "groq answer" }]);
    expect(cloudflare.doGenerateCalls).toHaveLength(0);
    expect(gemini.doGenerateCalls).toHaveLength(0);
    expect(warn).not.toHaveBeenCalled();
  });

  it("Groq 429 -> Cloudflare", async () => {
    const gemini = textModel("unused");
    install({ groq: failing(apiError(429)), cloudflare: textModel("cf answer"), gemini });
    const r = await getChatModel("gpt-oss-120b").doGenerate(CALL);
    expect(r.content).toEqual([{ type: "text", text: "cf answer" }]);
    expect(gemini.doGenerateCalls).toHaveLength(0);
  });

  it("Groq + Cloudflare 429 -> Gemini, one warn per hop with no message text", async () => {
    install({
      groq: failing(apiError(429, "secret groq text")),
      cloudflare: failing(apiError(429, "secret cf text")),
      gemini: textModel("gemini answer"),
    });
    const r = await getChatModel("qwen-3.8-27b").doGenerate(CALL);
    expect(r.content).toEqual([{ type: "text", text: "gemini answer" }]);
    expect(warn.mock.calls).toEqual([
      ["[ai] fallback", { from: "groq", to: "cloudflare", statusCode: 429 }],
      ["[ai] fallback", { from: "cloudflare", to: "gemini", statusCode: 429 }],
    ]);
    expect(JSON.stringify(warn.mock.calls)).not.toMatch(/secret/);
  });

  it("stream: Groq + Cloudflare fail before output -> Gemini text is streamed", async () => {
    const groq = streamModel([{ type: "stream-start", warnings: [] }, { type: "error", error: apiError(429) }]);
    const cloudflare = failing(apiError(503));
    install({ groq, cloudflare, gemini: streamModel(textParts("Gem", "ini")) });
    const { text, errors } = await collect(getChatModel("qwen-3.8-27b"));
    expect(text).toBe("Gemini");
    expect(errors).toEqual([]);
  });

  it("all three 429 -> one rate-limit chain error, user sees the limit message", async () => {
    install({ groq: failing(apiError(429)), cloudflare: failing(apiError(429)), gemini: failing(apiError(429)) });
    const err = await Promise.resolve(getChatModel("qwen-3.8-27b").doGenerate(CALL)).catch((e) => e);
    expect(err).toBeInstanceOf(AiChainError);
    expect(err.kind).toBe("rate-limit");
    expect(err.statusCode).toBe(429);
    expect(err.failures.map((f: { provider: string; kind: string }) => [f.provider, f.kind])).toEqual([
      ["groq", "rate-limit"],
      ["cloudflare", "rate-limit"],
      ["gemini", "rate-limit"],
    ]);
    expect(err.modelId).toBe("qwen-3.8-27b");
    expect(err.resetAt).toBeUndefined();
    expect(toUserMessage(err)).toBe("Limit reached for Qwen (fast responses). Try again in a minute.");
  });

  it("stream: all three fail before output -> doStream rejects with the chain error", async () => {
    install({ groq: failing(apiError(429)), cloudflare: failing(apiError(429)), gemini: failing(apiError(429)) });
    const err = await Promise.resolve(getChatModel("qwen-3.8-27b").doStream(CALL)).catch((e) => e);
    expect(err).toBeInstanceOf(AiChainError);
    expect(err.kind).toBe("rate-limit");
  });

  it("Cloudflare's daily neuron allowance (3036) is a rate limit resetting at the next 00:00 UTC", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-12T15:30:00Z"));
    const body = JSON.stringify({
      errors: [{ code: 3036, message: "You have used up your daily free allocation of 10,000 neurons." }],
    });
    install({
      groq: failing(apiError(429)),
      cloudflare: failing(apiError(429, "daily allocation", body)),
      gemini: failing(apiError(429)),
    });
    const err = await Promise.resolve(getChatModel("qwen-3.8-27b").doGenerate(CALL)).catch((e) => e);
    expect(err.kind).toBe("rate-limit");
    expect(err.failures[1]).toMatchObject({ provider: "cloudflare", kind: "rate-limit", resetAt: "2026-12-13T00:00:00.000Z" });
    expect(err.resetAt).toBe("2026-12-13T00:00:00.000Z");
  });

  it("a non-limit failure among the 429s -> not a rate-limit error (generic message)", async () => {
    vi.useFakeTimers();
    install({ groq: failing(apiError(429)), cloudflare: failing(apiError(500)), gemini: failing(apiError(429)) });
    const pending = Promise.resolve(getChatModel("qwen-3.8-27b").doGenerate(CALL)).catch((e) => e);
    await vi.advanceTimersByTimeAsync(1000); // a 5xx without reset info: the chain is re-run once
    const err = await pending;
    expect(err.kind).toBe("failed");
    expect(toUserMessage(err)).toBe("The AI request failed. Please try again.");
  });

  it("generate: an aborted signal never falls back", async () => {
    const ac = new AbortController();
    ac.abort();
    const cloudflare = textModel("unused");
    install({ groq: failing(new Error("aborted")), cloudflare, gemini: textModel("unused") });
    await expect(getChatModel("qwen-3.8-27b").doGenerate({ ...CALL, abortSignal: ac.signal })).rejects.toThrow("aborted");
    expect(cloudflare.doGenerateCalls).toHaveLength(0);
  });

  it("stream: an error after the first text propagates (no hop)", async () => {
    const cloudflare = streamModel(textParts("NOPE"));
    install({
      groq: streamModel([
        { type: "stream-start", warnings: [] },
        { type: "text-start", id: "t1" },
        { type: "text-delta", id: "t1", delta: "Hi" },
        { type: "error", error: apiError(429) },
      ]),
      cloudflare,
      gemini: streamModel(textParts("NOPE")),
    });
    const { text, errors } = await collect(getChatModel("qwen-3.8-27b"));
    expect(text).toBe("Hi");
    expect(errors).toHaveLength(1);
    expect(cloudflare.doStreamCalls).toHaveLength(0);
  });

  it("chatComplete uses the chain (Groq and Cloudflare limited -> Gemini answers)", async () => {
    install({ groq: failing(apiError(429)), cloudflare: failing(apiError(429)), gemini: textModel("from gemini") });
    await expect(chatComplete("qwen-3.8-27b", [{ role: "user", content: "hi" }])).resolves.toBe("from gemini");
  });

});

describe("rate-limit resets", () => {
  const NOW = new Date("2026-12-12T15:00:00Z");

  it("every provider limited -> the LATEST reset among them, with the model id", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    install({
      groq: failing(apiError(429, "x", undefined, { "x-ratelimit-reset-tokens": "7.66s", "x-ratelimit-reset-requests": "2m59.56s" })),
      cloudflare: failing(limited(40)),
      gemini: failing(geminiLimited("34s")),
    });
    const err = await Promise.resolve(getChatModel("gpt-oss-120b").doGenerate(CALL)).catch((e) => e);
    expect(err).toBeInstanceOf(AiChainError);
    expect(err.kind).toBe("rate-limit");
    expect(err.modelId).toBe("gpt-oss-120b");
    expect(err.resetAt).toBe("2026-12-12T15:02:59.560Z");
    expect(err.retryAfterSeconds).toBe(180);
    expect(err.failures.map((f: { resetAt?: string }) => f.resetAt)).toEqual([
      "2026-12-12T15:02:59.560Z",
      "2026-12-12T15:00:40.000Z",
      "2026-12-12T15:00:34.000Z",
    ]);
    expect(toUserMessage(err)).toBe("Limit reached for GPT (deeper analysis). Try again in about 3 min.");
    expect(toUserMessage(err)).not.toMatch(/secret|Quota exceeded/);
  });

  it("chatComplete: the limit message names the model and the wait", async () => {
    install({ groq: failing(limited(600)), cloudflare: failing(limited(200)), gemini: failing(limited(90)) });
    const err = await chatComplete("qwen-3.8-27b", [{ role: "user", content: "hi" }]).catch((e) => e);
    expect(err.message).toBe("Limit reached for Qwen (fast responses). Try again in about 10 min.");
    expect(err.cause).toBeInstanceOf(AiChainError);
  });

  it("long waits read in hours", async () => {
    install({ groq: failing(limited(5 * 3600)), cloudflare: failing(limited(60)), gemini: failing(limited(60)) });
    const err = await chatComplete("qwen-3.8-27b", [{ role: "user", content: "hi" }]).catch((e) => e);
    expect(err.message).toBe("Limit reached for Qwen (fast responses). Try again in about 5 hours.");
  });

  it("Cloudflare's 3036 daily cap is detected in the body whatever the HTTP status", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    const body = JSON.stringify({ errors: [{ code: 3036, message: "daily free allocation used" }] });
    install({ groq: failing(limited(60)), cloudflare: failing(apiError(400, "bad", body)), gemini: failing(limited(60)) });
    const err = await Promise.resolve(getChatModel("qwen-3.8-27b").doGenerate(CALL)).catch((e) => e);
    expect(err.failures[1]).toMatchObject({ provider: "cloudflare", kind: "rate-limit", resetAt: "2026-12-13T00:00:00.000Z" });
    expect(err.kind).toBe("rate-limit");
    expect(err.resetAt).toBe("2026-12-13T00:00:00.000Z");
  });
});

describe("Cloudflare 3036 detection is anchored on the error code", () => {
  it('a body merely mentioning 3036 (or the allocation wording) is not the daily cap; "code": 3036 is', async () => {
    const notCap = JSON.stringify({ errors: [{ code: 7000, message: "retry in 3036 ms; daily free allocation" }] });
    install({ groq: failing(limited(60)), cloudflare: failing(apiError(429, "x", notCap)), gemini: failing(limited(60)) });
    const err = await Promise.resolve(getChatModel("qwen-3.8-27b").doGenerate(CALL)).catch((e) => e);
    expect(err.failures[1].resetAt).toBeUndefined();

    const cap = '{"errors":[{"code": 3036,"message":"x"}]}';
    install({ groq: failing(limited(60)), cloudflare: failing(apiError(500, "x", cap)), gemini: failing(limited(60)) });
    const err2 = await Promise.resolve(getChatModel("qwen-3.8-27b").doGenerate(CALL)).catch((e) => e);
    expect(err2.failures[1]).toMatchObject({ kind: "rate-limit" });
    expect(err2.failures[1].resetAt).toMatch(/T00:00:00.000Z$/);
  });
});

describe("chain-level retry (every failure retryable, soonest reset <= 5 s)", () => {
  it("waits for the soonest reset, then re-runs the whole chain once", async () => {
    vi.useFakeTimers();
    const groq = new MockLanguageModelV4({
      doGenerate: vi
        .fn()
        .mockRejectedValueOnce(limited(2))
        .mockResolvedValue({ content: [{ type: "text", text: "groq after wait" }], finishReason: FINISH, usage: USAGE, warnings: [] }),
    });
    install({ groq, cloudflare: failing(limited(30)), gemini: failing(geminiLimited("4s")) });
    let settled = false;
    const pending = Promise.resolve(getChatModel("qwen-3.8-27b").doGenerate(CALL)).then((r) => {
      settled = true;
      return r;
    });
    await vi.advanceTimersByTimeAsync(1999);
    expect(settled).toBe(false);
    expect(groq.doGenerateCalls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    const r = await pending;
    expect(r.content).toEqual([{ type: "text", text: "groq after wait" }]);
    expect(groq.doGenerateCalls).toHaveLength(2);
  });

  it("waits at most 5 s, and re-runs only once", async () => {
    vi.useFakeTimers();
    const groq = failing(limited(5));
    install({ groq, cloudflare: failing(limited(5)), gemini: failing(apiError(503)) });
    const pending = Promise.resolve(getChatModel("qwen-3.8-27b").doGenerate(CALL)).catch((e) => e);
    await vi.advanceTimersByTimeAsync(5000);
    const err = await pending;
    expect(err).toBeInstanceOf(AiChainError);
    expect(groq.doGenerateCalls).toHaveLength(2);
  });

  it("no re-run when the soonest reset is over 5 s, or a failure is not retryable", async () => {
    const groq = failing(limited(6));
    install({ groq, cloudflare: failing(limited(60)), gemini: failing(limited(60)) });
    await expect(getChatModel("qwen-3.8-27b").doGenerate(CALL)).rejects.toBeInstanceOf(AiChainError);
    expect(groq.doGenerateCalls).toHaveLength(1);

    const groq2 = failing(limited(1));
    install({ groq: groq2, cloudflare: failing(apiError(400)), gemini: failing(limited(1)) });
    await expect(getChatModel("qwen-3.8-27b").doGenerate(CALL)).rejects.toBeInstanceOf(AiChainError);
    expect(groq2.doGenerateCalls).toHaveLength(1);

    const groq3 = failing(apiError(429)); // limits without any reset info: no re-run
    install({ groq: groq3, cloudflare: failing(apiError(429)), gemini: failing(apiError(429)) });
    await expect(getChatModel("qwen-3.8-27b").doGenerate(CALL)).rejects.toBeInstanceOf(AiChainError);
    expect(groq3.doGenerateCalls).toHaveLength(1);
  });

  it("an abort during the wait rejects at once, without re-running", async () => {
    vi.useFakeTimers();
    const ac = new AbortController();
    const groq = failing(limited(3));
    install({ groq, cloudflare: failing(limited(3)), gemini: failing(limited(3)) });
    const pending = Promise.resolve(getChatModel("qwen-3.8-27b").doGenerate({ ...CALL, abortSignal: ac.signal })).catch((e) => e);
    await vi.advanceTimersByTimeAsync(1000);
    ac.abort();
    await vi.advanceTimersByTimeAsync(0);
    const err = await pending;
    expect(err).not.toBeInstanceOf(AiChainError);
    expect(groq.doGenerateCalls).toHaveLength(1);
  });

  it("stream: re-runs the chain once after a short wait", async () => {
    vi.useFakeTimers();
    const groq = new MockLanguageModelV4({
      doStream: vi
        .fn()
        .mockRejectedValueOnce(limited(1))
        .mockResolvedValue({ stream: convertArrayToReadableStream(textParts("again")) }),
    });
    install({ groq, cloudflare: failing(limited(1)), gemini: failing(limited(1)) });
    const pending = Promise.resolve(getChatModel("qwen-3.8-27b").doStream(CALL));
    await vi.advanceTimersByTimeAsync(1000);
    const result = await pending;
    const reader = result.stream.getReader();
    let text = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value.type === "text-delta") text += value.delta;
    }
    expect(text).toBe("again");
  });
});

describe("provider env values are trimmed", () => {
  it("whitespace-only keys do not count as configured", () => {
    clearKeys();
    process.env.GROQ_API_KEY = "  \n";
    process.env.GOOGLE_GENERATIVE_AI_API_KEY = " ";
    expect(isAiConfigured()).toBe(false);
  });

  it("Cloudflare account id and token are trimmed before use", async () => {
    clearKeys();
    process.env.CLOUDFLARE_ACCOUNT_ID = "  acc-123\r\n";
    process.env.CLOUDFLARE_API_TOKEN = " cf-token \n";
    const calls: Array<{ url: string; auth: string | null }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit) => {
        calls.push({ url: String(url), auth: new Headers(init.headers).get("authorization") });
        return new Response(
          JSON.stringify({
            id: "x",
            object: "chat.completion",
            created: 0,
            model: "m",
            choices: [{ index: 0, message: { role: "assistant", content: "hi" }, finish_reason: "stop" }],
            usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }),
    );
    await getChatModel("qwen-3.8-27b").doGenerate(CALL);
    expect(calls).toEqual([
      { url: "https://api.cloudflare.com/client/v4/accounts/acc-123/ai/v1/chat/completions", auth: "Bearer cf-token" },
    ]);
  });
});

describe("blocked (safety / content-filter) responses", () => {
  it("generate: a blocked answer before any output falls through to the next provider", async () => {
    install({ groq: failing(apiError(429)), cloudflare: blockedModel(), gemini: textModel("gemini answer") });
    const r = await getChatModel("qwen-3.8-27b").doGenerate(CALL);
    expect(r.content).toEqual([{ type: "text", text: "gemini answer" }]);
    expect(warn).toHaveBeenCalledWith("[ai] fallback", { from: "cloudflare", to: "gemini", statusCode: undefined });
  });

  it("generate: Gemini blocked as the last provider -> user-safe error", async () => {
    install({ groq: failing(apiError(429)), cloudflare: failing(apiError(429)), gemini: blockedModel() });
    const err = await chatComplete("qwen-3.8-27b", [{ role: "user", content: "hi" }]).catch((e) => e);
    expect(err.cause).toBeInstanceOf(AiChainError);
    expect(err.cause.kind).toBe("failed");
    expect(err.message).toBe("The AI request failed. Please try again.");

    install({ groq: blockedModel(), cloudflare: blockedModel(), gemini: blockedModel() });
    const all = await chatComplete("qwen-3.8-27b", [{ role: "user", content: "hi" }]).catch((e) => e);
    expect(all.cause.kind).toBe("blocked");
    expect(all.message).toMatch(/couldn't answer that/i);
  });

  it("stream: a content-filter finish before any text falls through to the next provider", async () => {
    install({
      groq: failing(apiError(429)),
      cloudflare: streamModel([
        { type: "stream-start", warnings: [] },
        { type: "finish", finishReason: BLOCKED, usage: USAGE },
      ]),
      gemini: streamModel(textParts("Safe answer")),
    });
    const { text, errors } = await collect(getChatModel("qwen-3.8-27b"));
    expect(text).toBe("Safe answer");
    expect(errors).toEqual([]);
  });
});

describe("provider unavailable (401/402/403) cooldown", () => {
  it("skips a 402 provider for 10 minutes, logging once, then tries it again", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-12T10:00:00Z"));
    const groq = failing(apiError(402, "Payment required"));
    const cloudflare = textModel("cf answer");
    install({ groq, cloudflare, gemini: textModel("unused") });

    await getChatModel("qwen-3.8-27b").doGenerate(CALL);
    await getChatModel("gpt-oss-120b").doGenerate(CALL);
    expect(groq.doGenerateCalls).toHaveLength(1);
    expect(cloudflare.doGenerateCalls).toHaveLength(2);
    const unavailable = warn.mock.calls.filter((c: unknown[]) => c[0] === "[ai] provider unavailable");
    expect(unavailable).toEqual([["[ai] provider unavailable", { provider: "groq", statusCode: 402 }]]);

    vi.setSystemTime(new Date("2026-12-12T10:09:59Z"));
    await getChatModel("qwen-3.8-27b").doGenerate(CALL);
    expect(groq.doGenerateCalls).toHaveLength(1);

    vi.setSystemTime(new Date("2026-12-12T10:10:01Z"));
    await getChatModel("qwen-3.8-27b").doGenerate(CALL);
    expect(groq.doGenerateCalls).toHaveLength(2);
  });

  it("applies to every provider (Cloudflare 403, Gemini 401)", async () => {
    const cloudflare = failing(apiError(403));
    const gemini = failing(apiError(401));
    const groq = new MockLanguageModelV4({
      doGenerate: vi
        .fn()
        .mockRejectedValueOnce(apiError(429))
        .mockResolvedValue({ content: [{ type: "text", text: "groq" }], finishReason: FINISH, usage: USAGE, warnings: [] }),
    });
    install({ groq, cloudflare, gemini });
    await expect(getChatModel("qwen-3.8-27b").doGenerate(CALL)).rejects.toBeInstanceOf(AiChainError);
    const providers = warn.mock.calls
      .filter((c: unknown[]) => c[0] === "[ai] provider unavailable")
      .map((c: unknown[]) => (c[1] as { provider: string }).provider);
    expect(providers).toEqual(["cloudflare", "gemini"]);
    await getChatModel("qwen-3.8-27b").doGenerate(CALL);
    expect(cloudflare.doGenerateCalls).toHaveLength(1);
    expect(gemini.doGenerateCalls).toHaveLength(1);
  });

  it("an unavailable provider is not a rate limit and does not spoil the others' limit", async () => {
    install({ groq: failing(apiError(402)), cloudflare: failing(apiError(429)), gemini: failing(apiError(429)) });
    const err = await Promise.resolve(getChatModel("qwen-3.8-27b").doGenerate(CALL)).catch((e) => e);
    expect(err.kind).toBe("rate-limit");
    expect(err.failures[0]).toMatchObject({ provider: "groq", kind: "unavailable", statusCode: 402 });
    expect(err.failures[0].resetAt).toBeUndefined();
  });

  it("every provider unavailable -> key-rejected message; while all cool down they are still tried", async () => {
    const groq = failing(apiError(401));
    install({ groq, cloudflare: failing(apiError(402)), gemini: failing(apiError(403)) });
    const err = await Promise.resolve(getChatModel("qwen-3.8-27b").doGenerate(CALL)).catch((e) => e);
    expect(err.kind).toBe("unavailable");
    expect(toUserMessage(err)).toMatch(/key was rejected/);
    await Promise.resolve(getChatModel("qwen-3.8-27b").doGenerate(CALL)).catch(() => {});
    expect(groq.doGenerateCalls).toHaveLength(2);
  });
});

describe("reasoning effort", () => {
  it("sends reasoningEffort low to both Cloudflare models; Groq only for GPT-OSS; never to Gemini", async () => {
    for (const id of ["qwen-3.8-27b", "gpt-oss-120b"] as const) {
      const groq = failing(apiError(429));
      const cloudflare = failing(apiError(429));
      const gemini = textModel("ok");
      install({ groq, cloudflare, gemini });
      await getChatModel(id).doGenerate(CALL);
      expect(cloudflare.doGenerateCalls[0].providerOptions).toMatchObject({ cloudflare: { reasoningEffort: "low" } });
      expect(JSON.stringify(gemini.doGenerateCalls[0].providerOptions ?? {})).not.toContain("reasoningEffort");
      const groqOpts = JSON.stringify(groq.doGenerateCalls[0].providerOptions ?? {});
      if (id === "gpt-oss-120b") expect(groqOpts).toContain('"reasoningEffort":"low"');
      else expect(groqOpts).not.toContain("reasoningEffort");
    }
  });

  it("the real Cloudflare provider posts reasoning_effort low to the account's OpenAI-compatible endpoint", async () => {
    clearKeys();
    process.env.CLOUDFLARE_ACCOUNT_ID = "acc-123";
    process.env.CLOUDFLARE_API_TOKEN = "cf-token";
    const calls: Array<{ url: string; body: Record<string, unknown>; auth: string | null }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit) => {
        calls.push({
          url: String(url),
          body: JSON.parse(String(init.body)),
          auth: new Headers(init.headers).get("authorization"),
        });
        return new Response(
          JSON.stringify({
            id: "x",
            object: "chat.completion",
            created: 0,
            model: "m",
            choices: [{ index: 0, message: { role: "assistant", content: "hi" }, finish_reason: "stop" }],
            usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      })
    );
    await getChatModel("qwen-3.8-27b").doGenerate(CALL);
    await getChatModel("gpt-oss-120b").doGenerate(CALL);
    expect(calls.map((c) => c.url)).toEqual([
      "https://api.cloudflare.com/client/v4/accounts/acc-123/ai/v1/chat/completions",
      "https://api.cloudflare.com/client/v4/accounts/acc-123/ai/v1/chat/completions",
    ]);
    expect(calls.map((c) => [c.body.model, c.body.reasoning_effort])).toEqual([
      ["@cf/qwen/qwen3.8-27b", "low"],
      ["@cf/openai/gpt-oss-120b", "low"],
    ]);
    expect(calls[0].auth).toBe("Bearer cf-token");
  });
});
