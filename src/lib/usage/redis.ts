import { Redis } from "@upstash/redis";

/** The Upstash commands the allowance and usage code uses. */
export type UsageRedis = Pick<Redis, "get" | "mget" | "set" | "incrby" | "expire" | "multi">;

let client: UsageRedis | null = null;

/** The shared Upstash client, built on first use (env is read then, not at import). */
export function usageRedis(): UsageRedis {
  client ??= Redis.fromEnv();
  return client;
}

/** Test seam: swap the client (pass null to go back to the real one). */
export function __setUsageRedisForTests(fake: UsageRedis | null): void {
  client = fake;
}
