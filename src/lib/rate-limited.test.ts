import { describe, it, expect } from "vitest";
import { allowanceReachedResponse, rateLimitedBody, rateLimitedResponse } from "./rate-limited";

const NOW = Date.parse("2026-12-12T15:00:00Z");

describe("rateLimitedBody", () => {
  it("adds retryAfterSeconds (rounded up) and resetAt for a future reset", () => {
    expect(rateLimitedBody("Slow down.", NOW + 1500, NOW)).toEqual({
      error: { code: "RATE_LIMITED", message: "Slow down.", retryAfterSeconds: 2, resetAt: "2026-12-12T15:00:01.500Z" },
    });
  });

  it("leaves the timing out when the reset is missing, invalid or past", () => {
    for (const reset of [undefined, null, "soon", NaN, NOW - 1, NOW]) {
      expect(rateLimitedBody("Slow down.", reset, NOW)).toEqual({ error: { code: "RATE_LIMITED", message: "Slow down." } });
    }
  });
});

describe("rateLimitedResponse", () => {
  it("429 without a Retry-After header when the reset is unknown", async () => {
    const res = rateLimitedResponse("Slow down.", undefined);
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBeNull();
    expect((await res.json()).error.code).toBe("RATE_LIMITED");
  });
});

describe("allowanceReachedResponse", () => {
  const fast = { modelId: "qwen-3.8-27b" as const, label: "Qwen (fast responses)", used: 50_210, allowance: 50_000, resetAt: "2026-12-12T19:00:00.000Z" };
  const deep = { modelId: "gpt-oss-120b" as const, label: "GPT (deeper analysis)", used: 100, allowance: 25_000, resetAt: "2026-12-12T19:00:00.000Z" };

  it("429 ALLOWANCE_REACHED with the model, usage, reset and Retry-After; suggests the other model when it has allowance left", async () => {
    const res = allowanceReachedResponse(fast, deep, NOW);
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe(String(4 * 3600));
    expect(await res.json()).toEqual({
      error: {
        code: "ALLOWANCE_REACHED",
        message: "You've used today's allowance for Qwen (fast responses).",
        modelId: "qwen-3.8-27b",
        modelLabel: "Qwen (fast responses)",
        used: 50_210,
        allowance: 50_000,
        resetAt: "2026-12-12T19:00:00.000Z",
        retryAfterSeconds: 4 * 3600,
        alternative: { modelId: "gpt-oss-120b", modelLabel: "GPT (deeper analysis)" },
      },
    });
  });

  it("no alternative when the other model is used up too", async () => {
    const res = allowanceReachedResponse(fast, { ...deep, used: 25_000 }, NOW);
    expect((await res.json()).error.alternative).toBeUndefined();
    const none = allowanceReachedResponse(fast, null, NOW);
    expect((await none.json()).error.alternative).toBeUndefined();
  });
});
