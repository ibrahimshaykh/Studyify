import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";

function createLazyRatelimit(
  prefix: string,
  limit: number,
  window: `${number} ${"s" | "m" | "h" | "d"}`
) {
  let instance: Ratelimit | null = null;
  function get(): Ratelimit {
    if (!instance) {
      instance = new Ratelimit({
        redis: Redis.fromEnv(),
        limiter: Ratelimit.slidingWindow(limit, window),
        prefix,
      });
    }
    return instance;
  }
  return {
    /** Consumes one request. */
    limit: (key: string) => get().limit(key),
    /** Reads what is left (and when it resets) without consuming anything. */
    getRemaining: (key: string) => get().getRemaining(key),
  };
}

// 20 uploads per 15 minutes per user — closes the old app's gap where notes
// upload (OCR + text extraction, both CPU/IO heavy) had no rate limit at all.
export const notesRatelimit = createLazyRatelimit("ratelimit:notes", 20, "15 m");

// 30 chat messages per 15 minutes per user — protects the shared Groq/Cloudflare/Gemini
// API key budget, mirroring the old app's aiLimiter.
export const chatRatelimit = createLazyRatelimit("ratelimit:chat", 30, "15 m");

// 15 summary generations per 15 minutes per user — map-reduce summarization can
// make several AI calls per request (one per segment, plus the combine pass),
// so this budget is intentionally tighter than chat's per-message limit.
export const summariesRatelimit = createLazyRatelimit("ratelimit:summaries", 15, "15 m");

// 10 quiz generate/add-more requests per 15 minutes per user — batched question
// generation can make several AI calls per request (one per 10-question batch).
export const quizzesRatelimit = createLazyRatelimit("ratelimit:quizzes", 10, "15 m");

// 20 insights requests per 15 minutes per user — one AI call per request, generous
// since it's a lightweight, infrequently-refreshed summary blurb.
export const insightsRatelimit = createLazyRatelimit("ratelimit:insights", 20, "15 m");

// 10 URL notes per hour per user — each one triggers an outbound page fetch
// during ingestion.
export const urlNotesRatelimit = createLazyRatelimit("ratelimit:url-notes", 10, "1 h");

// 60 usage reads per minute per user -- the chat meter reads it on mount and after resets; this only
// stops a script from hammering Redis (and the stored-zone check) through it.
export const usageRatelimit = createLazyRatelimit("ratelimit:usage", 60, "1 m");
