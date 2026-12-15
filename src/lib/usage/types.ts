// Client-safe usage types (no server imports).
import type { ModelId } from "@/lib/ai/model-ids";

/** One model's daily allowance for the signed-in student; `resetAt` is their next local midnight (ISO). */
export type ModelUsage = { modelId: ModelId; label: string; used: number; allowance: number; resetAt: string };

/** True when the student has no allowance left for the model today. */
export const isExhausted = (u: Pick<ModelUsage, "used" | "allowance">) => u.used >= u.allowance;
