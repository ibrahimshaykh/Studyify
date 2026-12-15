import { wrapLanguageModel, defaultSettingsMiddleware } from "ai";
import type {
  LanguageModelV4,
  LanguageModelV4CallOptions,
  LanguageModelV4GenerateResult,
  LanguageModelV4StreamPart,
  LanguageModelV4StreamResult,
} from "@ai-sdk/provider";
import { createGroq } from "@ai-sdk/groq";
import { createGoogle } from "@ai-sdk/google";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";

import type { ModelId } from "./model-ids";
import { rateLimitResetOf } from "./rate-limit-info";

// The id list lives in a client-safe module; re-exported here for server callers.
export { MODEL_IDS, DEFAULT_MODEL_ID, isModelId, resolveModelId, LEGACY_MODEL_ALIASES } from "./model-ids";
export type { ModelId } from "./model-ids";

/** Router-only model: not offered in the picker, no fallback (router failures already degrade to "search"). */
export const ROUTER_MODEL_ID = "router" as const;
export type ChatModelId = ModelId | typeof ROUTER_MODEL_ID;

export type ProviderName = "groq" | "cloudflare" | "gemini";

/** Provider ids per chat model. Every chain ends with the same Gemini model (GEMINI_FALLBACK_MODEL). */
const CHAINS: Record<ModelId, { groq: string; cloudflare: string; gptOss: boolean }> = {
  "qwen-3.8-27b": { groq: "qwen/qwen3.8-27b", cloudflare: "@cf/qwen/qwen3.8-27b", gptOss: false },
  "gpt-oss-120b": { groq: "openai/gpt-oss-120b", cloudflare: "@cf/openai/gpt-oss-120b", gptOss: true },
};
const ROUTER_GROQ_ID = "openai/gpt-oss-20b";
/** Free tier: 15 RPM / 500 RPD for this key (gemini-2.5-* ids 404). */
const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";

/** A provider env value, trimmed (pasted keys often carry a newline); undefined when blank. */
const env = (name: string): string | undefined => process.env[name]?.trim() || undefined;

const geminiModelId = () => env("GEMINI_FALLBACK_MODEL") || DEFAULT_GEMINI_MODEL;

export class AiNotConfiguredError extends Error {
  constructor() {
    super("AI isn't configured — add GROQ_API_KEY (or the Cloudflare / Gemini keys) on the server.");
    this.name = "AiNotConfiguredError";
  }
}

type ModelFactory = (provider: ProviderName, providerModelId: string) => LanguageModelV4;

const defaultFactory: ModelFactory = (provider, providerModelId) => {
  if (provider === "groq") return createGroq({ apiKey: env("GROQ_API_KEY") })(providerModelId);
  if (provider === "gemini") return createGoogle({ apiKey: env("GOOGLE_GENERATIVE_AI_API_KEY") })(providerModelId);
  const account = encodeURIComponent(env("CLOUDFLARE_ACCOUNT_ID") ?? "");
  return createOpenAICompatible({
    name: "cloudflare",
    baseURL: `https://api.cloudflare.com/client/v4/accounts/${account}/ai/v1`,
    apiKey: env("CLOUDFLARE_API_TOKEN"),
    includeUsage: true, // streamed replies report token usage (per-student allowance)
  }).chatModel(providerModelId);
};

let factory: ModelFactory = defaultFactory;

/** Test seam: swap the provider model factory (pass null to restore the real providers). Also clears cooldowns. */
export function __setModelFactoryForTests(fn: ModelFactory | null): void {
  factory = fn ?? defaultFactory;
  cooldownUntil.clear();
}

/** Which chat providers have credentials (the daily allowance pool counts only these). */
export function configuredProviders(): Record<ProviderName, boolean> {
  return {
    groq: Boolean(env("GROQ_API_KEY")),
    cloudflare: Boolean(env("CLOUDFLARE_ACCOUNT_ID") && env("CLOUDFLARE_API_TOKEN")),
    gemini: Boolean(env("GOOGLE_GENERATIVE_AI_API_KEY")),
  };
}

/** True when at least one chat provider is configured. */
export function isAiConfigured(): boolean {
  return Object.values(configuredProviders()).some(Boolean);
}

/** Low reasoning effort keeps reasoning tokens (and latency) small. Option name: `reasoningEffort` (Cloudflare: `reasoning_effort`, default xhigh). */
function withReasoning(model: LanguageModelV4, provider: ProviderName): LanguageModelV4 {
  return wrapLanguageModel({
    model,
    middleware: defaultSettingsMiddleware({ settings: { providerOptions: { [provider]: { reasoningEffort: "low" } } } }),
  });
}

type Candidate = { provider: ProviderName; model: LanguageModelV4 };

/**
 * The chat model for `id`: Groq, then Cloudflare Workers AI, then Gemini, each used only when the ones
 * before it fail before producing any output. Providers without credentials are skipped.
 */
export function getChatModel(id: ChatModelId): LanguageModelV4 {
  const has = configuredProviders();
  if (id === ROUTER_MODEL_ID) {
    if (!has.groq) throw new AiNotConfiguredError();
    return withReasoning(factory("groq", ROUTER_GROQ_ID), "groq");
  }

  const ids = CHAINS[id];
  const candidates: Candidate[] = [];
  if (has.groq) {
    const groq = factory("groq", ids.groq);
    candidates.push({ provider: "groq", model: ids.gptOss ? withReasoning(groq, "groq") : groq });
  }
  if (has.cloudflare) {
    candidates.push({ provider: "cloudflare", model: withReasoning(factory("cloudflare", ids.cloudflare), "cloudflare") });
  }
  if (has.gemini) candidates.push({ provider: "gemini", model: factory("gemini", geminiModelId()) });
  if (candidates.length === 0) throw new AiNotConfiguredError();
  return chainModel(candidates, id);
}

// ---- failures ---------------------------------------------------------------------------------

export type FailureKind = "rate-limit" | "unavailable" | "blocked" | "failed";
export type ProviderFailure = {
  provider: ProviderName;
  kind: FailureKind;
  statusCode?: number;
  /** ISO time the limit resets, when known (Cloudflare's daily allowance: next 00:00 UTC). */
  resetAt?: string;
  /** The provider's raw error (for header parsing); never shown to users or logged. */
  error: unknown;
};

/**
 * Every provider in the chain failed before producing output. `kind` summarises them, ignoring
 * unavailable (401/402/403) providers: "rate-limit" only when all the rest hit a limit; `resetAt`
 * is then the latest known reset (no answer is possible before it) and `retryAfterSeconds` the wait.
 */
export class AiChainError extends Error {
  readonly failures: ProviderFailure[];
  readonly kind: FailureKind;
  readonly statusCode?: number;
  readonly resetAt?: string;
  readonly retryAfterSeconds?: number;
  /** The chat model the chain served (undefined for the router). */
  readonly modelId?: ModelId;

  constructor(failures: ProviderFailure[], modelId?: ModelId) {
    super("No AI provider could answer.");
    this.name = "AiChainError";
    this.failures = failures;
    this.modelId = modelId;
    const relevant = failures.filter((f) => f.kind !== "unavailable");
    if (relevant.length === 0) this.kind = "unavailable";
    else if (relevant.every((f) => f.kind === "rate-limit")) this.kind = "rate-limit";
    else if (relevant.every((f) => f.kind === "blocked")) this.kind = "blocked";
    else this.kind = "failed";
    // "failed": the status of the last non-limit failure, so a mix of limits and errors never reads as a limit.
    const telling = this.kind === "failed" ? relevant.filter((f) => f.kind !== "rate-limit") : failures;
    this.statusCode = this.kind === "rate-limit" ? 429 : telling.at(-1)?.statusCode;
    if (this.kind === "rate-limit") {
      const resets = relevant.map((f) => f.resetAt).filter((r): r is string => Boolean(r)).sort();
      this.resetAt = resets.at(-1);
      if (this.resetAt) this.retryAfterSeconds = Math.max(0, Math.ceil((Date.parse(this.resetAt) - Date.now()) / 1000));
    }
  }
}

/** A safety/content-filter finish before any output: the next provider may still answer. */
class BlockedResponseError extends Error {
  constructor() {
    super("Response blocked by the provider's safety filter.");
    this.name = "BlockedResponseError";
  }
}

function statusOf(err: unknown): number | undefined {
  const raw = (err as { statusCode?: unknown; status?: unknown } | null) ?? {};
  if (typeof raw.statusCode === "number") return raw.statusCode;
  return typeof raw.status === "number" ? raw.status : undefined;
}

function nextUtcMidnight(now: number): string {
  const d = new Date(now);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1)).toISOString();
}

/**
 * The error body as text, for code matching only: the raw body, the parsed `data`, or a plain stream
 * error object. Never the whole Error (its `requestBodyValues` hold the student's prompt).
 */
function bodyText(err: unknown): string {
  const e = (err as { responseBody?: unknown; data?: unknown } | null) ?? {};
  let text = typeof e.responseBody === "string" ? e.responseBody : "";
  try {
    if (e.data !== undefined) text += JSON.stringify(e.data);
    else if (!text && err && typeof err === "object" && !(err instanceof Error)) text = JSON.stringify(err);
  } catch {
    // unserialisable: nothing more to read
  }
  return text;
}

/** Cloudflare error code 3036: the daily free allocation of neurons is used up (any HTTP status); resets 00:00 UTC. */
const isCloudflareDailyCap = (err: unknown) => /"code"\s*:\s*3036\b/.test(bodyText(err));

function classify(provider: ProviderName, err: unknown): ProviderFailure {
  const statusCode = statusOf(err);
  if (err instanceof BlockedResponseError) return { provider, kind: "blocked", error: err };
  if (provider === "cloudflare" && isCloudflareDailyCap(err)) {
    return { provider, kind: "rate-limit", statusCode, resetAt: nextUtcMidnight(Date.now()), error: err };
  }
  if (statusCode === 401 || statusCode === 402 || statusCode === 403) {
    return { provider, kind: "unavailable", statusCode, error: err };
  }
  const message = (err as { message?: unknown } | null)?.message;
  if (statusCode === 429 || (statusCode === undefined && typeof message === "string" && /rate.?limit|quota/i.test(message))) {
    return { provider, kind: "rate-limit", statusCode, resetAt: rateLimitResetOf(err)?.resetAt, error: err };
  }
  return { provider, kind: "failed", statusCode, error: err };
}

// ---- chain-level retry --------------------------------------------------------------------------

const CHAIN_RETRY_MAX_MS = 5_000;
/** A 5xx carries no reset: a short pause before the one re-run. */
const SERVER_ERROR_RETRY_MS = 1_000;

const isServerError = (f: ProviderFailure) => f.kind === "failed" && (f.statusCode ?? 0) >= 500;

/**
 * How long to wait before re-running the whole chain once, or null for no re-run. Only when every
 * failure (unavailable providers aside: they are skipped anyway) is a limit or a 5xx, and the soonest
 * known reset is at most 5 s away (or a 5xx without reset info).
 */
function chainRetryDelay(failures: ProviderFailure[], now: number): number | null {
  const relevant = failures.filter((f) => f.kind !== "unavailable");
  if (relevant.length === 0 || !relevant.every((f) => f.kind === "rate-limit" || isServerError(f))) return null;
  const resets = relevant.filter((f) => f.resetAt).map((f) => Math.max(0, Date.parse(f.resetAt!) - now));
  const soonest = resets.length ? Math.min(...resets) : undefined;
  if (soonest !== undefined && soonest <= CHAIN_RETRY_MAX_MS) return soonest;
  if (relevant.some((f) => isServerError(f) && !f.resetAt)) return Math.min(soonest ?? Infinity, SERVER_ERROR_RETRY_MS);
  return null;
}

/** Resolves after `ms`, or rejects with the abort reason as soon as `signal` aborts. */
function pause(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    function onAbort() {
      clearTimeout(timer);
      reject(signal!.reason);
    }
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/** Runs the chain; when it fails in a way a short wait can fix, waits (abort-aware) and runs it once more. */
async function withChainRetry<T>(signal: AbortSignal | undefined, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err) {
    if (!(err instanceof AiChainError)) throw err;
    const delay = chainRetryDelay(err.failures, Date.now());
    if (delay === null) throw err;
    console.warn("[ai] chain retry", { waitMs: delay });
    await pause(delay, signal);
    return run();
  }
}

// ---- provider cooldown (401/402/403) ----------------------------------------------------------

const COOLDOWN_MS = 10 * 60_000;
const cooldownUntil = new Map<ProviderName, number>();

const coolingDown = (provider: ProviderName) => (cooldownUntil.get(provider) ?? 0) > Date.now();

/** An unavailable provider is skipped for COOLDOWN_MS so requests don't pay its latency; logged once per cooldown. */
function noteFailure(failure: ProviderFailure) {
  if (failure.kind !== "unavailable" || coolingDown(failure.provider)) return;
  cooldownUntil.set(failure.provider, Date.now() + COOLDOWN_MS);
  console.warn("[ai] provider unavailable", { provider: failure.provider, statusCode: failure.statusCode });
}

// ---- the chain ----------------------------------------------------------------------------------

/** Stream parts that carry no model output; an error after only these is still safe to retry elsewhere. */
const PREAMBLE_PARTS = new Set<LanguageModelV4StreamPart["type"]>(["stream-start", "response-metadata", "raw", "ping"]);

const isBlocked = (finishReason: { unified: string }) => finishReason.unified === "content-filter";

function chainModel(candidates: Candidate[], modelId: ModelId): LanguageModelV4 {
  const first = candidates[0].model;

  /** Providers to try now: cooling-down ones are skipped, unless every one is cooling down. */
  const order = () => {
    const active = candidates.filter((c) => !coolingDown(c.provider));
    return active.length ? active : candidates;
  };

  /** Records a failure and logs the hop (provider + status code only, never message text). */
  const fail = (failures: ProviderFailure[], list: Candidate[], i: number, err: unknown) => {
    const failure = classify(list[i].provider, err);
    failures.push(failure);
    noteFailure(failure);
    const next = list[i + 1];
    if (next) console.warn("[ai] fallback", { from: list[i].provider, to: next.provider, statusCode: failure.statusCode });
  };

  async function generateOnce(options: LanguageModelV4CallOptions): Promise<LanguageModelV4GenerateResult> {
    const list = order();
    const failures: ProviderFailure[] = [];
    for (let i = 0; i < list.length; i++) {
      try {
        const result = await list[i].model.doGenerate(options);
        const hasText = result.content.some((c) => c.type === "text" && c.text.length > 0);
        if (isBlocked(result.finishReason) && !hasText) throw new BlockedResponseError();
        return result;
      } catch (err) {
        if (options.abortSignal?.aborted) throw err;
        fail(failures, list, i, err);
      }
    }
    throw new AiChainError(failures, modelId);
  }

  async function streamOnce(options: LanguageModelV4CallOptions): Promise<LanguageModelV4StreamResult> {
    const list = order();
    const failures: ProviderFailure[] = [];
    for (let i = 0; i < list.length; i++) {
      let result: LanguageModelV4StreamResult;
      try {
        result = await list[i].model.doStream(options);
      } catch (err) {
        if (options.abortSignal?.aborted) throw err;
        fail(failures, list, i, err);
        continue;
      }

      // Read ahead until the first real output part. A failure before that point means the user
      // has seen nothing yet, so switching providers is invisible; after it, errors propagate.
      const reader = result.stream.getReader();
      const buffered: LanguageModelV4StreamPart[] = [];
      let failure: { error: unknown } | undefined;
      for (;;) {
        let next: ReadableStreamReadResult<LanguageModelV4StreamPart>;
        try {
          next = await reader.read();
        } catch (err) {
          if (options.abortSignal?.aborted) throw err;
          failure = { error: err };
          break;
        }
        if (next.done) break;
        const part = next.value;
        if (!options.abortSignal?.aborted) {
          if (part.type === "error") failure = { error: part.error };
          else if (part.type === "finish" && isBlocked(part.finishReason)) failure = { error: new BlockedResponseError() };
          if (failure) break;
        }
        buffered.push(part);
        if (!PREAMBLE_PARTS.has(part.type)) break;
      }
      if (failure) {
        reader.cancel().catch(() => {});
        fail(failures, list, i, failure.error);
        continue;
      }

      const stream = new ReadableStream<LanguageModelV4StreamPart>({
        start(controller) {
          for (const part of buffered) controller.enqueue(part);
        },
        async pull(controller) {
          try {
            const { done, value } = await reader.read();
            if (done) controller.close();
            else controller.enqueue(value);
          } catch (err) {
            controller.error(err);
          }
        },
        cancel(reason) {
          return reader.cancel(reason);
        },
      });
      return { ...result, stream };
    }
    throw new AiChainError(failures, modelId);
  }

  const doGenerate = (options: LanguageModelV4CallOptions) =>
    withChainRetry(options.abortSignal, () => generateOnce(options));
  const doStream = (options: LanguageModelV4CallOptions) => withChainRetry(options.abortSignal, () => streamOnce(options));

  return {
    specificationVersion: "v4",
    provider: first.provider,
    modelId: first.modelId,
    supportedUrls: first.supportedUrls,
    doGenerate,
    doStream,
  };
}
