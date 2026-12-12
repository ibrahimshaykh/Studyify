import { describe, it, expect } from "vitest";
import { rateLimitedBody, rateLimitedResponse } from "./rate-limited";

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
