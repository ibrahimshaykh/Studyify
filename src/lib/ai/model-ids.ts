// Client-safe chat model ids: no provider SDK imports, so client components can use them.
export type ModelId = "qwen-3.8-27b" | "gpt-oss-120b";

export const MODEL_IDS: readonly ModelId[] = ["qwen-3.8-27b", "gpt-oss-120b"];
export const DEFAULT_MODEL_ID: ModelId = "qwen-3.8-27b";

/** Model for quizzes, summaries and insights: the fast default (no reasoning tokens eating JSON budgets, light on free-tier TPM). */
export const GENERATION_MODEL_ID: ModelId = DEFAULT_MODEL_ID;

/** Plain-language picker copy; technical ids never reach the UI. */
export const MODEL_LABELS: Record<ModelId, string> = {
  "qwen-3.8-27b": "Qwen (fast responses)",
  "gpt-oss-120b": "GPT (deeper analysis)",
};
export const MODEL_DESCRIPTIONS: Record<ModelId, string> = {
  "qwen-3.8-27b": "Quick answers for everyday questions",
  "gpt-oss-120b": "Slower, more thorough explanations",
};

/** Retired ids still found in stored conversations/summaries or old clients; they map to the default. */
export const LEGACY_MODEL_ALIASES: Record<string, ModelId> = {
  "llama-3.1-8b-instant": DEFAULT_MODEL_ID,
  "llama-3.3-70b-versatile": DEFAULT_MODEL_ID,
};

export function isModelId(x: unknown): x is ModelId {
  return typeof x === "string" && (MODEL_IDS as readonly string[]).includes(x);
}

/** A current id, or the alias target of a retired id; undefined for anything else. */
export function resolveModelId(x: unknown): ModelId | undefined {
  if (isModelId(x)) return x;
  if (typeof x === "string" && Object.hasOwn(LEGACY_MODEL_ALIASES, x)) return LEGACY_MODEL_ALIASES[x];
  return undefined;
}
