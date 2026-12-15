// When a provider's rate limit resets, read from its 429 response (headers and/or error body).
// Pure helpers: no SDK imports, errors are read by shape.

export type RateLimitReset = { retryAfterSeconds: number; resetAt: string /* ISO */ };

const MAX_MS = 24 * 60 * 60_000;
/** Gemini's per-day quotas reset at midnight Pacific time. */
const GOOGLE_QUOTA_ZONE = "America/Los_Angeles";

const DURATION = /^(?:(\d+(?:\.\d+)?)h)?(?:(\d+(?:\.\d+)?)m(?!s))?(?:(\d+(?:\.\d+)?)s)?(?:(\d+(?:\.\d+)?)ms)?$/;
const BARE_SECONDS = /^\d+(?:\.\d+)?$/;
/** A bare reset value above this is an epoch timestamp, not a duration. */
const EPOCH_THRESHOLD = 1e9;
const EPOCH_MS_THRESHOLD = 1e12;

/** A reset header value as ms from `now`: an epoch timestamp (seconds or ms) or a duration. */
function resetHeaderMs(raw: string, now: number): number | null {
  const s = raw.trim();
  if (BARE_SECONDS.test(s) && Number(s) > EPOCH_THRESHOLD) {
    const n = Number(s);
    return (n > EPOCH_MS_THRESHOLD ? n : n * 1000) - now;
  }
  return parseDuration(s);
}

/** Groq-style durations ("7.66s", "2m59.56s", "1h2m3s", "350ms") or bare seconds ("11.5") in ms; null if invalid. */
export function parseDuration(raw: string): number | null {
  const s = raw.trim();
  if (!s) return null;
  if (BARE_SECONDS.test(s)) return Math.round(Number(s) * 1000);
  const m = DURATION.exec(s);
  if (!m || !(m[1] || m[2] || m[3] || m[4])) return null;
  const [h, min, sec, ms] = [m[1], m[2], m[3], m[4]].map((v) => (v ? Number(v) : 0));
  return Math.round(h * 3_600_000 + min * 60_000 + sec * 1000 + ms);
}

function retryAfterMs(raw: string, now: number): number | null {
  const s = raw.trim();
  if (BARE_SECONDS.test(s)) return Number(s) * 1000;
  const date = Date.parse(s);
  return Number.isNaN(date) ? null : date - now;
}

function lowerKeys(headers: Record<string, string | undefined> | undefined): Map<string, string> {
  const out = new Map<string, string>();
  for (const [k, v] of Object.entries(headers ?? {})) if (typeof v === "string") out.set(k.toLowerCase(), v);
  return out;
}

type GoogleDetail = { "@type"?: unknown; retryDelay?: unknown; violations?: unknown };

function googleDetails(body: unknown): GoogleDetail[] {
  let parsed = body;
  if (typeof body === "string") {
    try {
      parsed = JSON.parse(body);
    } catch {
      return [];
    }
  }
  const details = (parsed as { error?: { details?: unknown } } | null)?.error?.details;
  return Array.isArray(details) ? details.filter((d): d is GoogleDetail => !!d && typeof d === "object") : [];
}

const typeIs = (d: GoogleDetail, name: string) => typeof d["@type"] === "string" && d["@type"].endsWith(`.${name}`);

/** The UTC ms of the next 00:00 in `timeZone` after `now`. */
export function nextMidnightIn(now: number, timeZone: string): number {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
  });
  const parts = (ms: number) => {
    const p = Object.fromEntries(fmt.formatToParts(ms).map((x) => [x.type, Number(x.value)]));
    return p as Record<"year" | "month" | "day" | "hour" | "minute" | "second", number>;
  };
  // Offset of the zone from UTC at `ms` (zone wall clock minus UTC), to the second.
  const offset = (ms: number) => {
    const p = parts(ms);
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000;
  };
  const today = parts(now);
  const wallMidnight = Date.UTC(today.year, today.month - 1, today.day + 1);
  const guess = wallMidnight - offset(now);
  return wallMidnight - offset(guess); // corrects across a DST change
}

/**
 * When a 429 resets. Sources, in order: `retry-after` (seconds or HTTP date); the latest
 * `x-ratelimit-reset-*` header (Groq durations, Cerebras bare seconds); Gemini's
 * `RetryInfo.retryDelay` in the error body. A Gemini per-day quota failure pushes the reset to the
 * next Pacific midnight. Capped at 24 h; null when nothing usable is present.
 */
export function parseRateLimitReset(
  headers: Record<string, string | undefined> | undefined,
  now: number = Date.now(),
  body?: unknown,
): RateLimitReset | null {
  const h = lowerKeys(headers);
  let ms: number | null = null;

  const retryAfter = h.get("retry-after");
  if (retryAfter !== undefined) ms = retryAfterMs(retryAfter, now);

  if (ms === null) {
    for (const [k, v] of h) {
      if (!k.startsWith("x-ratelimit-reset-")) continue;
      const d = resetHeaderMs(v, now);
      if (d !== null && (ms === null || d > ms)) ms = d;
    }
  }

  const details = body === undefined ? [] : googleDetails(body);
  if (ms === null) {
    const delay = details.find((d) => typeIs(d, "RetryInfo") && typeof d.retryDelay === "string")?.retryDelay as string | undefined;
    if (delay !== undefined) ms = parseDuration(delay);
  }
  const daily = details.some(
    (d) =>
      typeIs(d, "QuotaFailure") &&
      Array.isArray(d.violations) &&
      d.violations.some((v) => /PerDay/i.test(String((v as { quotaId?: unknown } | null)?.quotaId ?? ""))),
  );
  if (daily) ms = Math.max(ms ?? 0, nextMidnightIn(now, GOOGLE_QUOTA_ZONE) - now);

  if (ms === null || !Number.isFinite(ms)) return null;
  ms = Math.min(Math.max(ms, 0), MAX_MS);
  return { retryAfterSeconds: Math.ceil(ms / 1000), resetAt: new Date(now + ms).toISOString() };
}

type ApiErrorLike = {
  statusCode?: unknown;
  responseHeaders?: Record<string, string>;
  responseBody?: unknown;
  data?: unknown;
};

/** The provider error inside an AI SDK RetryError (its `lastError`), else the error itself. */
function unwrap(err: unknown): ApiErrorLike | null {
  if (!err || typeof err !== "object") return null;
  const inner = (err as { lastError?: unknown }).lastError;
  return (inner && typeof inner === "object" ? inner : err) as ApiErrorLike;
}

/** True for an HTTP 429 from a provider (AI SDK APICallError, possibly wrapped in a RetryError). */
export function isRateLimitError(err: unknown): boolean {
  return unwrap(err)?.statusCode === 429;
}

/** The reset of a provider 429, from its response headers and error body; null when unknown. */
export function rateLimitResetOf(err: unknown, now: number = Date.now()): RateLimitReset | null {
  const e = unwrap(err);
  if (!e) return null;
  // Gemini's parsed `data` keeps the error details; the raw body is the fallback.
  return (
    (e.data !== undefined ? parseRateLimitReset(e.responseHeaders, now, e.data) : null) ??
    parseRateLimitReset(e.responseHeaders, now, e.responseBody)
  );
}
