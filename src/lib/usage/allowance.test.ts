import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const distinctMock = vi.fn();
vi.mock("@/models/chat-message.model", () => ({
  ChatMessage: { distinct: (...args: unknown[]) => distinctMock(...args) },
}));

import {
  ACTIVE_WINDOW_DAYS,
  POOL_DEFAULTS,
  __resetAllowanceCacheForTests,
  allowanceBounds,
  computeDailyAllowance,
  countActiveStudents,
  getDailyAllowances,
  poolTokensPerDay,
} from "./allowance";
import { __setUsageRedisForTests } from "./redis";
import { fakeRedis, type FakeRedis } from "./fake-redis.test-util";

const ENV_KEYS = [
  "GROQ_API_KEY",
  "CLOUDFLARE_ACCOUNT_ID",
  "CLOUDFLARE_API_TOKEN",
  "GOOGLE_GENERATIVE_AI_API_KEY",
  "POOL_TOKENS_GROQ_FAST",
  "POOL_TOKENS_GROQ_DEEP",
  "POOL_TOKENS_CLOUDFLARE",
  "POOL_TOKENS_GEMINI",
  "ALLOWANCE_MIN_PER_STUDENT",
  "ALLOWANCE_MAX_PER_STUDENT",
  "ALLOWANCE_MIN_STUDENTS",
];
const saved: Record<string, string | undefined> = {};
const NOW = Date.parse("2026-12-15T10:00:00Z");
const ALL = { groq: true, cloudflare: true, gemini: true };
const NONE = { groq: false, cloudflare: false, gemini: false };

let redis: FakeRedis;

beforeEach(() => {
  for (const k of ENV_KEYS) {
    saved[k] = process.env[k];
    delete process.env[k];
  }
  distinctMock.mockReset();
  redis = fakeRedis();
  __setUsageRedisForTests(redis);
  __resetAllowanceCacheForTests();
});
afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  __setUsageRedisForTests(null);
  vi.restoreAllMocks();
});

describe("computeDailyAllowance", () => {
  const bounds = { minPerStudent: 5_000, maxPerStudent: 100_000, minStudents: 5 };

  it("splits the pool evenly between active students", () => {
    expect(computeDailyAllowance({ poolTokensPerDay: 1_000_000, activeStudents: 20, ...bounds })).toBe(50_000);
  });

  it("floors the share", () => {
    expect(computeDailyAllowance({ poolTokensPerDay: 100_000, activeStudents: 7, ...bounds })).toBe(14_285);
  });

  it("never divides by fewer than minStudents (including zero active students)", () => {
    expect(computeDailyAllowance({ poolTokensPerDay: 300_000, activeStudents: 0, ...bounds })).toBe(60_000);
    expect(computeDailyAllowance({ poolTokensPerDay: 300_000, activeStudents: 2, ...bounds })).toBe(60_000);
    expect(computeDailyAllowance({ poolTokensPerDay: 300_000, activeStudents: 6, ...bounds })).toBe(50_000);
  });

  it("clamps to maxPerStudent", () => {
    expect(computeDailyAllowance({ poolTokensPerDay: 11_000_000, activeStudents: 3, ...bounds })).toBe(100_000);
  });

  it("clamps to minPerStudent", () => {
    expect(computeDailyAllowance({ poolTokensPerDay: 200_000, activeStudents: 1_000, ...bounds })).toBe(5_000);
    expect(computeDailyAllowance({ poolTokensPerDay: 0, activeStudents: 10, ...bounds })).toBe(5_000);
  });
});

describe("allowanceBounds (operator env)", () => {
  it("defaults: 5,000 min, 100,000 max, 5 students", () => {
    expect(allowanceBounds()).toEqual({ minPerStudent: 5_000, maxPerStudent: 100_000, minStudents: 5 });
  });

  it("reads positive integers", () => {
    process.env.ALLOWANCE_MIN_PER_STUDENT = "8000";
    process.env.ALLOWANCE_MAX_PER_STUDENT = " 40000 ";
    process.env.ALLOWANCE_MIN_STUDENTS = "12";
    expect(allowanceBounds()).toEqual({ minPerStudent: 8_000, maxPerStudent: 40_000, minStudents: 12 });
  });

  it("invalid values fall back to the defaults", () => {
    for (const bad of ["0", "-5", "1.5", "abc", "", "1e9", "99999999999999999999"]) {
      process.env.ALLOWANCE_MIN_PER_STUDENT = bad;
      process.env.ALLOWANCE_MAX_PER_STUDENT = bad;
      process.env.ALLOWANCE_MIN_STUDENTS = bad;
      expect(allowanceBounds()).toEqual({ minPerStudent: 5_000, maxPerStudent: 100_000, minStudents: 5 });
    }
  });

  it("a min above the max is lowered to the max", () => {
    process.env.ALLOWANCE_MIN_PER_STUDENT = "200000";
    process.env.ALLOWANCE_MAX_PER_STUDENT = "50000";
    expect(allowanceBounds()).toMatchObject({ minPerStudent: 50_000, maxPerStudent: 50_000 });
  });
});

describe("poolTokensPerDay", () => {
  it("defaults: Groq per model + half of each shared pool", () => {
    expect(POOL_DEFAULTS).toEqual({ groqFast: 5_500_000, groqDeep: 5_500_000, cloudflare: 200_000, gemini: 2_750_000 });
    expect(poolTokensPerDay("qwen-3.8-27b", ALL)).toBe(5_500_000 + 100_000 + 1_375_000);
    expect(poolTokensPerDay("gpt-oss-120b", ALL)).toBe(5_500_000 + 100_000 + 1_375_000);
  });

  it("sums only the configured providers", () => {
    expect(poolTokensPerDay("qwen-3.8-27b", { groq: true, cloudflare: false, gemini: false })).toBe(5_500_000);
    expect(poolTokensPerDay("qwen-3.8-27b", { groq: false, cloudflare: true, gemini: false })).toBe(100_000);
    expect(poolTokensPerDay("qwen-3.8-27b", { groq: false, cloudflare: false, gemini: true })).toBe(1_375_000);
    expect(poolTokensPerDay("qwen-3.8-27b", NONE)).toBe(0);
  });

  it("reads the operator's pool sizes; the shared pools are split between the two models", () => {
    process.env.POOL_TOKENS_GROQ_FAST = "1000000";
    process.env.POOL_TOKENS_GROQ_DEEP = "400000";
    process.env.POOL_TOKENS_CLOUDFLARE = "300001";
    process.env.POOL_TOKENS_GEMINI = "60000";
    expect(poolTokensPerDay("qwen-3.8-27b", ALL)).toBe(1_000_000 + 150_000 + 30_000);
    expect(poolTokensPerDay("gpt-oss-120b", ALL)).toBe(400_000 + 150_000 + 30_000);
  });

  it("0 is a valid pool size: the operator can zero out a provider", () => {
    process.env.POOL_TOKENS_GROQ_FAST = "0";
    process.env.POOL_TOKENS_GEMINI = "0";
    expect(poolTokensPerDay("qwen-3.8-27b", ALL)).toBe(100_000);
  });

  it("invalid pool values fall back to the defaults", () => {
    process.env.POOL_TOKENS_GROQ_FAST = "lots";
    process.env.POOL_TOKENS_GEMINI = "-1";
    expect(poolTokensPerDay("qwen-3.8-27b", ALL)).toBe(5_500_000 + 100_000 + 1_375_000);
  });
});

describe("countActiveStudents", () => {
  it("counts distinct userIds with a user message in the last 6 days", async () => {
    distinctMock.mockResolvedValue(["user_a", "user_b", "user_c"]);
    await expect(countActiveStudents(NOW)).resolves.toBe(3);
    expect(ACTIVE_WINDOW_DAYS).toBe(6);
    const [field, filter] = distinctMock.mock.calls[0];
    expect(field).toBe("userId");
    expect(filter).toEqual({ role: "user", createdAt: { $gte: new Date(NOW - 6 * 86_400_000) } });
  });
});

describe("getDailyAllowances", () => {
  const KEY_FAST = "allowance:qwen-3.8-27b:2026-12-15";
  const KEY_DEEP = "allowance:gpt-oss-120b:2026-12-15";

  beforeEach(() => {
    process.env.GROQ_API_KEY = "test-groq";
    process.env.POOL_TOKENS_GROQ_FAST = "1000000";
    process.env.POOL_TOKENS_GROQ_DEEP = "500000";
  });

  it("computes from the pool and the active students, and caches per model for the UTC day (48 h TTL)", async () => {
    distinctMock.mockResolvedValue(Array.from({ length: 20 }, (_, i) => `u${i}`));
    const result = await getDailyAllowances(NOW);
    expect(result["qwen-3.8-27b"]).toEqual({ allowance: 50_000, activeStudents: 20, pool: 1_000_000 });
    expect(result["gpt-oss-120b"]).toEqual({ allowance: 25_000, activeStudents: 20, pool: 500_000 });
    expect(redis.store.get(KEY_FAST)).toEqual({ allowance: 50_000, activeStudents: 20, pool: 1_000_000 });
    expect(redis.store.get(KEY_DEEP)).toEqual({ allowance: 25_000, activeStudents: 20, pool: 500_000 });
    expect(redis.ttl.get(KEY_FAST)).toBe(48 * 3600);
    expect(redis.set).toHaveBeenCalledWith(KEY_FAST, expect.anything(), { nx: true, ex: 48 * 3600 });
  });

  it("computes once per UTC day: later calls (and later sign-ins) reuse the cached value", async () => {
    distinctMock.mockResolvedValue(["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"]);
    const first = await getDailyAllowances(NOW);
    distinctMock.mockResolvedValue(Array.from({ length: 500 }, (_, i) => `u${i}`));
    __resetAllowanceCacheForTests(); // another server instance: no in-process memo, only Redis
    const later = await getDailyAllowances(NOW + 6 * 3_600_000);
    expect(later).toEqual(first);
    expect(distinctMock).toHaveBeenCalledTimes(1);
  });

  it("concurrent first calls of the day share one computation (in-process pending promise)", async () => {
    let resolve!: (ids: string[]) => void;
    distinctMock.mockReturnValue(new Promise<string[]>((r) => (resolve = r)));
    const calls = [getDailyAllowances(NOW), getDailyAllowances(NOW), getDailyAllowances(NOW)];
    await Promise.resolve();
    resolve(["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"]);
    const [a, b, c] = await Promise.all(calls);
    expect(a).toEqual(b);
    expect(b).toEqual(c);
    expect(distinctMock).toHaveBeenCalledTimes(1);
    expect(vi.mocked(redis.mget).mock.calls.length).toBe(1);
  });

  it("the in-process memo spares Redis on the same UTC day", async () => {
    distinctMock.mockResolvedValue(["a"]);
    await getDailyAllowances(NOW);
    const reads = vi.mocked(redis.mget).mock.calls.length;
    await getDailyAllowances(NOW + 60_000);
    expect(vi.mocked(redis.mget).mock.calls.length).toBe(reads);
  });

  it("a new UTC day recomputes", async () => {
    distinctMock.mockResolvedValue(Array.from({ length: 10 }, (_, i) => `u${i}`));
    await getDailyAllowances(NOW);
    distinctMock.mockResolvedValue(Array.from({ length: 40 }, (_, i) => `u${i}`));
    const next = await getDailyAllowances(NOW + 86_400_000);
    expect(next["qwen-3.8-27b"]).toEqual({ allowance: 25_000, activeStudents: 40, pool: 1_000_000 });
    expect(redis.store.has("allowance:qwen-3.8-27b:2026-12-16")).toBe(true);
  });

  it("SET NX race: when another instance stored first, its value wins and is adopted", async () => {
    distinctMock.mockResolvedValue(["a", "b", "c", "d", "e"]);
    const theirs = { allowance: 12_345, activeStudents: 81, pool: 1_000_000 };
    // The other instance writes between our read (miss) and our SET NX.
    vi.mocked(redis.mget).mockImplementationOnce((async () => {
      const misses = [null, null];
      redis.store.set(KEY_FAST, theirs);
      return misses;
    }) as never);
    const result = await getDailyAllowances(NOW);
    expect(result["qwen-3.8-27b"]).toEqual(theirs);
    expect(redis.store.get(KEY_FAST)).toEqual(theirs);
    expect(result["gpt-oss-120b"].activeStudents).toBe(5);
  });

  it("a malformed cached value is recomputed and overwritten", async () => {
    redis.store.set(KEY_FAST, { allowance: "lots" });
    distinctMock.mockResolvedValue(["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"]);
    const result = await getDailyAllowances(NOW);
    expect(result["qwen-3.8-27b"]).toEqual({ allowance: 100_000, activeStudents: 10, pool: 1_000_000 });
    expect(redis.store.get(KEY_FAST)).toEqual({ allowance: 100_000, activeStudents: 10, pool: 1_000_000 });
  });

  it("Redis failure: computes in-process and still answers", async () => {
    redis.fail();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    distinctMock.mockResolvedValue(Array.from({ length: 20 }, (_, i) => `u${i}`));
    const result = await getDailyAllowances(NOW);
    expect(result["qwen-3.8-27b"]).toEqual({ allowance: 50_000, activeStudents: 20, pool: 1_000_000 });
    expect(warn).toHaveBeenCalled();
  });

  it("Redis failure: the fallback is memoised briefly, then Redis is tried again", async () => {
    redis.fail();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    distinctMock.mockResolvedValue(["a"]);
    await getDailyAllowances(NOW);
    await getDailyAllowances(NOW + 30_000);
    expect(distinctMock).toHaveBeenCalledTimes(1);
    redis.fail(false);
    await getDailyAllowances(NOW + 120_000);
    expect(distinctMock).toHaveBeenCalledTimes(2);
    expect(redis.store.has(KEY_FAST)).toBe(true);
  });
});
