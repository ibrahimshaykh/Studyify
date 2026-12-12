// Client-safe chat model ids: no provider SDK imports, so client components can use them.
export type ModelId = "llama-3.1-8b-instant" | "llama-3.3-70b-versatile";

export const MODEL_IDS: readonly ModelId[] = ["llama-3.1-8b-instant", "llama-3.3-70b-versatile"];
export const DEFAULT_MODEL_ID: ModelId = "llama-3.1-8b-instant";

export function isModelId(x: unknown): x is ModelId {
  return typeof x === "string" && (MODEL_IDS as readonly string[]).includes(x);
}
