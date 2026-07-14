import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";

let instance: Ratelimit | null = null;

// 20 uploads per 15 minutes per user — generous for real use, but closes the
// old app's gap where notes upload (which triggers OCR + text extraction, both
// CPU/IO heavy) had no rate limit at all.
function getRatelimit(): Ratelimit {
  if (!instance) {
    instance = new Ratelimit({
      redis: Redis.fromEnv(),
      limiter: Ratelimit.slidingWindow(20, "15 m"),
      prefix: "ratelimit:notes",
    });
  }
  return instance;
}

export const notesRatelimit = {
  limit: (key: string) => getRatelimit().limit(key),
};
