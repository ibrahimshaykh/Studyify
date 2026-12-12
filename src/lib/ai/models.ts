import { wrapLanguageModel } from "ai";
import type { LanguageModelV4, LanguageModelV4Middleware, LanguageModelV4StreamPart } from "@ai-sdk/provider";
import { createGroq } from "@ai-sdk/groq";
import { createCerebras } from "@ai-sdk/cerebras";

export type ModelId = "llama-3.1-8b-instant" | "llama-3.3-70b-versatile";

export const MODEL_IDS: readonly ModelId[] = ["llama-3.1-8b-instant", "llama-3.3-70b-versatile"];
export const DEFAULT_MODEL_ID: ModelId = "llama-3.1-8b-instant";
export const ROUTER_MODEL_ID: ModelId = "llama-3.1-8b-instant";

export function isModelId(x: unknown): x is ModelId {
  return typeof x === "string" && (MODEL_IDS as readonly string[]).includes(x);
}

/** Groq is primary; these are the closest Cerebras models used as the fallback. */
export const CEREBRAS_MODEL_IDS: Record<ModelId, string> = {
  "llama-3.1-8b-instant": "llama3.1-8b",
  "llama-3.3-70b-versatile": "gpt-oss-120b",
};

export class AiNotConfiguredError extends Error {
  constructor() {
    super("AI isn't configured — add GROQ_API_KEY (or CEREBRAS_API_KEY) on the server.");
    this.name = "AiNotConfiguredError";
  }
}

export type ProviderName = "groq" | "cerebras";
type ModelFactory = (provider: ProviderName, providerModelId: string) => LanguageModelV4;

const defaultFactory: ModelFactory = (provider, providerModelId) =>
  provider === "groq"
    ? createGroq({ apiKey: process.env.GROQ_API_KEY })(providerModelId)
    : createCerebras({ apiKey: process.env.CEREBRAS_API_KEY })(providerModelId);

let factory: ModelFactory = defaultFactory;

/** Test seam: swap the provider model factory (pass null to restore the real providers). */
export function __setModelFactoryForTests(fn: ModelFactory | null): void {
  factory = fn ?? defaultFactory;
}

/** True when at least one chat provider key is configured. */
export function isAiConfigured(): boolean {
  return Boolean(process.env.GROQ_API_KEY || process.env.CEREBRAS_API_KEY);
}

/**
 * The chat model for `id`: Groq, falling back to Cerebras when Groq fails before producing any output.
 * With only one provider key set, that provider is used alone.
 */
export function getChatModel(id: ModelId): LanguageModelV4 {
  const hasGroq = Boolean(process.env.GROQ_API_KEY);
  const hasCerebras = Boolean(process.env.CEREBRAS_API_KEY);
  if (!hasGroq && !hasCerebras) throw new AiNotConfiguredError();

  const groq = hasGroq ? factory("groq", id) : undefined;
  const cerebras = hasCerebras ? factory("cerebras", CEREBRAS_MODEL_IDS[id]) : undefined;
  if (groq && cerebras) return wrapLanguageModel({ model: groq, middleware: fallbackMiddleware(cerebras) });
  return (groq ?? cerebras)!;
}

/** Stream parts that carry no model output; an error after only these is still safe to retry elsewhere. */
const PREAMBLE_PARTS = new Set<LanguageModelV4StreamPart["type"]>(["stream-start", "response-metadata", "raw", "ping"]);

/** Logs that the fallback triggered: provider + status code only, never the error message text. */
function warnFallback(err: unknown) {
  const raw = (err as { statusCode?: unknown; status?: unknown } | null) ?? {};
  const statusCode = typeof raw.statusCode === "number" ? raw.statusCode : typeof raw.status === "number" ? raw.status : undefined;
  console.warn("[ai] fallback", { provider: "groq", statusCode });
}

function fallbackMiddleware(fallback: LanguageModelV4): LanguageModelV4Middleware {
  return {
    specificationVersion: "v4",

    async wrapGenerate({ doGenerate, params }) {
      try {
        return await doGenerate();
      } catch (err) {
        if (params.abortSignal?.aborted) throw err;
        warnFallback(err);
        return fallback.doGenerate(params);
      }
    },

    async wrapStream({ doStream, params }) {
      let primary: Awaited<ReturnType<typeof doStream>>;
      try {
        primary = await doStream();
      } catch (err) {
        if (params.abortSignal?.aborted) throw err;
        warnFallback(err);
        return fallback.doStream(params);
      }

      // Read ahead until the first real output part. An error before that point means the user
      // has seen nothing yet, so switching providers is invisible; after it, errors propagate.
      const reader = primary.stream.getReader();
      const buffered: LanguageModelV4StreamPart[] = [];
      for (;;) {
        let next: ReadableStreamReadResult<LanguageModelV4StreamPart>;
        try {
          next = await reader.read();
        } catch (err) {
          if (params.abortSignal?.aborted) throw err;
          warnFallback(err);
          return fallback.doStream(params);
        }
        if (next.done) break;
        const part = next.value;
        if (part.type === "error" && !params.abortSignal?.aborted) {
          reader.cancel().catch(() => {});
          warnFallback(part.error);
          return fallback.doStream(params);
        }
        buffered.push(part);
        if (!PREAMBLE_PARTS.has(part.type)) break;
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
      return { ...primary, stream };
    },
  };
}
