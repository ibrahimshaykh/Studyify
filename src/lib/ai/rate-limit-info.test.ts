import { describe, it, expect } from "vitest";
import { APICallError, RetryError } from "ai";
import {
  parseDuration,
  parseRateLimitReset,
  isRateLimitError,
  rateLimitResetOf,
  nextMidnightIn,
} from "./rate-limit-info";

const NOW = Date.parse("2026-12-12T15:00:00.000Z");
const at = (ms: number) => new Date(NOW + ms).toISOString();

describe("parseDuration", () => {
  it.each([
    ["7.66s", 7660],
    ["2m59.56s", 179_560],
    ["1h2m3s", 3_723_000],
    ["350ms", 350],
    ["1m", 60_000],
    ["3h", 10_800_000],
    ["34s", 34_000],
    ["33011.382867", 33_011_383], // Cerebras-style bare seconds
    ["0s", 0],
  ])("%s -> %d ms", (raw, ms) => {
    expect(parseDuration(raw)).toBe(ms);
  });

  it.each(["", "abc", "s", "1x", "-5s", "1m2h", "NaN"])("%j is invalid", (raw) => {
    expect(parseDuration(raw)).toBeNull();
  });
});

describe("parseRateLimitReset", () => {
  it("retry-after in seconds", () => {
    expect(parseRateLimitReset({ "retry-after": "30" }, NOW)).toEqual({ retryAfterSeconds: 30, resetAt: at(30_000) });
  });

  it("retry-after as an HTTP date", () => {
    const date = new Date(NOW + 90_000).toUTCString();
    expect(parseRateLimitReset({ "retry-after": date }, NOW)).toEqual({ retryAfterSeconds: 90, resetAt: at(90_000) });
  });

  it("retry-after wins over the reset headers (checked first)", () => {
    const r = parseRateLimitReset({ "retry-after": "5", "x-ratelimit-reset-tokens": "2m" }, NOW);
    expect(r?.retryAfterSeconds).toBe(5);
  });

  it("Groq reset headers: the later of tokens and requests", () => {
    expect(
      parseRateLimitReset({ "x-ratelimit-reset-tokens": "7.66s", "x-ratelimit-reset-requests": "2m59.56s" }, NOW),
    ).toEqual({ retryAfterSeconds: 180, resetAt: at(179_560) });
    expect(parseRateLimitReset({ "x-ratelimit-reset-tokens": "1h2m3s", "x-ratelimit-reset-requests": "350ms" }, NOW)).toEqual({
      retryAfterSeconds: 3723,
      resetAt: at(3_723_000),
    });
  });

  it("any x-ratelimit-reset-* header (Cerebras names, any case)", () => {
    const r = parseRateLimitReset({ "X-RateLimit-Reset-Tokens-Minute": "11.5", "x-ratelimit-reset-requests-day": "garbage" }, NOW);
    expect(r).toEqual({ retryAfterSeconds: 12, resetAt: at(11_500) });
  });

  it("only x-ratelimit-reset-* headers count (a bare x-ratelimit-reset or x-ratelimit-resetx does not)", () => {
    expect(parseRateLimitReset({ "x-ratelimit-reset": "30", "x-ratelimit-resetfoo": "40" }, NOW)).toBeNull();
  });

  it("a reset value above 1e9 is an epoch timestamp (seconds or milliseconds), not a duration", () => {
    const epochSeconds = String((NOW + 90_000) / 1000);
    expect(parseRateLimitReset({ "x-ratelimit-reset-requests": epochSeconds }, NOW)).toEqual({
      retryAfterSeconds: 90,
      resetAt: at(90_000),
    });
    expect(parseRateLimitReset({ "x-ratelimit-reset-tokens": String(NOW + 45_000) }, NOW)).toEqual({
      retryAfterSeconds: 45,
      resetAt: at(45_000),
    });
  });

  it("missing or garbage headers -> null", () => {
    expect(parseRateLimitReset({}, NOW)).toBeNull();
    expect(parseRateLimitReset(undefined, NOW)).toBeNull();
    expect(parseRateLimitReset({ "retry-after": "soon", "x-ratelimit-reset-tokens": "later" }, NOW)).toBeNull();
    expect(parseRateLimitReset({ "x-ratelimit-remaining-tokens": "0" }, NOW)).toBeNull();
  });

  it("caps at 24 hours", () => {
    expect(parseRateLimitReset({ "retry-after": String(3 * 86_400) }, NOW)).toEqual({
      retryAfterSeconds: 86_400,
      resetAt: at(86_400_000),
    });
  });

  it("a past HTTP date -> 0 seconds, resetAt now", () => {
    const date = new Date(NOW - 60_000).toUTCString();
    expect(parseRateLimitReset({ "retry-after": date }, NOW)).toEqual({ retryAfterSeconds: 0, resetAt: at(0) });
  });

  it("Gemini body RetryInfo.retryDelay (parsed object or JSON string)", () => {
    const body = {
      error: {
        code: 429,
        message: "Quota exceeded",
        status: "RESOURCE_EXHAUSTED",
        details: [{ "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: "34s" }],
      },
    };
    expect(parseRateLimitReset({}, NOW, body)).toEqual({ retryAfterSeconds: 34, resetAt: at(34_000) });
    expect(parseRateLimitReset(undefined, NOW, JSON.stringify(body))).toEqual({ retryAfterSeconds: 34, resetAt: at(34_000) });
    expect(parseRateLimitReset({}, NOW, "not json")).toBeNull();
  });

  it("Gemini per-day quota -> next midnight Pacific time (daily quotas reset then)", () => {
    const body = {
      error: {
        code: 429,
        status: "RESOURCE_EXHAUSTED",
        details: [
          {
            "@type": "type.googleapis.com/google.rpc.QuotaFailure",
            violations: [{ quotaId: "EmbedContentRequestsPerDayPerProjectPerModel-FreeTier" }],
          },
          { "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: "20s" },
        ],
      },
    };
    // 15:00Z on 12 Dec = 07:00 PST; next PT midnight = 13 Dec 08:00Z.
    expect(parseRateLimitReset({}, NOW, body)).toEqual({ retryAfterSeconds: 17 * 3600, resetAt: "2026-12-13T08:00:00.000Z" });
  });
});

describe("nextMidnightIn", () => {
  it("UTC and Pacific (standard and daylight time)", () => {
    expect(new Date(nextMidnightIn(NOW, "UTC")).toISOString()).toBe("2026-12-13T00:00:00.000Z");
    expect(new Date(nextMidnightIn(NOW, "America/Los_Angeles")).toISOString()).toBe("2026-12-13T08:00:00.000Z");
    const summer = Date.parse("2026-07-01T20:00:00Z"); // 13:00 PDT
    expect(new Date(nextMidnightIn(summer, "America/Los_Angeles")).toISOString()).toBe("2026-07-02T07:00:00.000Z");
  });
});

function apiError(statusCode: number, opts: { headers?: Record<string, string>; body?: string; data?: unknown } = {}) {
  return new APICallError({
    message: "secret provider text",
    url: "https://example.test",
    requestBodyValues: {},
    statusCode,
    responseHeaders: opts.headers,
    responseBody: opts.body,
    data: opts.data,
  });
}

describe("isRateLimitError / rateLimitResetOf", () => {
  it("reads headers from an APICallError, also when wrapped in a RetryError", () => {
    const e = apiError(429, { headers: { "retry-after": "12" } });
    expect(isRateLimitError(e)).toBe(true);
    expect(rateLimitResetOf(e, NOW)).toEqual({ retryAfterSeconds: 12, resetAt: at(12_000) });
    const wrapped = new RetryError({ message: "retries", reason: "maxRetriesExceeded", errors: [apiError(500), e] });
    expect(isRateLimitError(wrapped)).toBe(true);
    expect(rateLimitResetOf(wrapped, NOW)).toEqual({ retryAfterSeconds: 12, resetAt: at(12_000) });
  });

  it("reads Gemini's RetryInfo from the parsed data or the raw body", () => {
    const body = JSON.stringify({
      error: { code: 429, message: "x", status: "RESOURCE_EXHAUSTED", details: [{ "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: "8s" }] },
    });
    expect(rateLimitResetOf(apiError(429, { body }), NOW)?.retryAfterSeconds).toBe(8);
    expect(rateLimitResetOf(apiError(429, { data: JSON.parse(body) }), NOW)?.retryAfterSeconds).toBe(8);
  });

  it("not a rate limit: other statuses and plain errors", () => {
    expect(isRateLimitError(apiError(500))).toBe(false);
    expect(isRateLimitError(new Error("boom"))).toBe(false);
    expect(isRateLimitError(null)).toBe(false);
    expect(rateLimitResetOf(new Error("boom"), NOW)).toBeNull();
  });
});
