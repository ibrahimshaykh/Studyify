import { NextResponse } from "next/server";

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
