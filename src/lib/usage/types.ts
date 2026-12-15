// Client-safe usage types (no server imports).
import type { ModelId } from "@/lib/ai/model-ids";

/** One model's daily allowance for the signed-in student; `resetAt` is their next local midnight (ISO). */
export type ModelUsage = { modelId: ModelId; label: string; used: number; allowance: number; resetAt: string };

/** True when the student has no allowance left for the model today. */
export const isExhausted = (u: Pick<ModelUsage, "used" | "allowance">) => u.used >= u.allowance;

/** A reservation's settlement: exactly one of these takes effect; later calls do nothing. */
export type UsageLease = {
  /** Tokens reserved up front (an upper-bound estimate). */
  readonly reserved: number;
  /** Replaces the reservation with the tokens actually used; returns the model's usage after it (null on failure). */
  commit(actualTokens: number): Promise<ModelUsage | null>;
  /** Gives the whole reservation back (nothing reached a provider). */
  release(): Promise<void>;
};

/** Reserving either succeeded (a lease to settle) or would exceed the allowance (`usage` = before it). */
export type ReserveResult = { ok: true; lease: UsageLease; usage: ModelUsage } | { ok: false; usage: ModelUsage };

/** Reserves tokens against one student's allowance for one model, before each provider call. */
export type TokenMeter = { reserve(estimate: number): Promise<ReserveResult> };

/** Thrown before a provider call when reserving its tokens would exceed the student's allowance. */
export class AllowanceExceededError extends Error {
  readonly usage: ModelUsage;
  constructor(usage: ModelUsage) {
    super(`You've used today's allowance for ${usage.label}.`);
    this.name = "AllowanceExceededError";
    this.usage = usage;
  }
}

/** The AllowanceExceededError in `err` or its `cause`, else null. */
export function allowanceErrorOf(err: unknown): AllowanceExceededError | null {
  if (err instanceof AllowanceExceededError) return err;
  const cause = (err as { cause?: unknown } | null)?.cause;
  return cause instanceof AllowanceExceededError ? cause : null;
}
