import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";

const redis = Redis.fromEnv();

// 20 uploads per 15 minutes per user — generous for real use, but closes the
// old app's gap where notes upload (which triggers OCR + text extraction, both
// CPU/IO heavy) had no rate limit at all.
export const notesRatelimit = new Ratelimit({
  redis,
  limiter: Ratelimit.slidingWindow(20, "15 m"),
  prefix: "ratelimit:notes",
});
