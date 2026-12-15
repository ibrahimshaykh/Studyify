import { NextResponse } from "next/server";
import type { ModelId } from "@/lib/ai/model-ids";
import { isExhausted, type ModelUsage } from "@/lib/usage/types";

export type RateLimitedBody = {
  error: { code: "RATE_LIMITED"; message: string; retryAfterSeconds?: number; resetAt?: string };
};

/**
 * The app limiter's 429 body: `{ error: { code: "RATE_LIMITED", message, retryAfterSeconds, resetAt } }`.
 * `reset` is the Upstash limiter result's `reset` (Unix ms); the timing fields are left out when it
 * is missing or already past.
 */
export function rateLimitedBody(message: string, reset: unknown, now: number = Date.now()): RateLimitedBody {
  const error: RateLimitedBody["error"] = { code: "RATE_LIMITED", message };
  if (typeof reset === "number" && Number.isFinite(reset) && reset > now) {
    error.retryAfterSeconds = Math.ceil((reset - now) / 1000);
    error.resetAt = new Date(reset).toISOString();
  }
  return { error };
}

/** 429 JSON response for an app (per-user) limit, with a Retry-After header when the reset is known. */
export function rateLimitedResponse(message: string, reset: unknown): NextResponse<RateLimitedBody> {
  const body = rateLimitedBody(message, reset);
  const seconds = body.error.retryAfterSeconds;
  return NextResponse.json(body, {
    status: 429,
    ...(seconds !== undefined ? { headers: { "Retry-After": String(seconds) } } : {}),
  });
}

export type AllowanceReachedBody = {
  error: {
    code: "ALLOWANCE_REACHED";
    message: string;
    modelId: ModelId;
    modelLabel: string;
    used: number;
    allowance: number;
    resetAt: string;
    retryAfterSeconds: number;
    /** The other model, when it still has allowance left today. */
    alternative?: { modelId: ModelId; modelLabel: string };
  };
};

/**
 * 429 JSON when the student has used today's allowance for the chosen model: the model, the server's
 * own usage numbers, the local-midnight reset, and the other model when it still has allowance.
 */
export function allowanceReachedResponse(
  usage: ModelUsage,
  other: ModelUsage | null | undefined,
  now: number = Date.now(),
): NextResponse<AllowanceReachedBody> {
  const retryAfterSeconds = Math.max(0, Math.ceil((Date.parse(usage.resetAt) - now) / 1000));
  const body: AllowanceReachedBody = {
    error: {
      code: "ALLOWANCE_REACHED",
      message: `You've used today's allowance for ${usage.label}.`,
      modelId: usage.modelId,
      modelLabel: usage.label,
      used: usage.used,
      allowance: usage.allowance,
      resetAt: usage.resetAt,
      retryAfterSeconds,
      ...(other && !isExhausted(other) ? { alternative: { modelId: other.modelId, modelLabel: other.label } } : {}),
    },
  };
  return NextResponse.json(body, { status: 429, headers: { "Retry-After": String(retryAfterSeconds) } });
}
