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

function apiError(statusCode: number, message = "provider said no", responseBody?: string) {
  return new APICallError({ message, url: "https://example.test", requestBodyValues: {}, statusCode, responseBody });
}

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

  it("all three 429 -> one rate-limit chain error, user sees the busy message", async () => {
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
    expect(toUserMessage(err)).toMatch(/^The AI is busy right now/);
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
    install({ groq: failing(apiError(429)), cloudflare: failing(apiError(500)), gemini: failing(apiError(429)) });
    const err = await Promise.resolve(getChatModel("qwen-3.8-27b").doGenerate(CALL)).catch((e) => e);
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
