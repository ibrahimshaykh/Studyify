import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("./allowance", () => ({ getDailyAllowances: vi.fn() }));

import { getDailyAllowances } from "./allowance";
import { __setUsageRedisForTests } from "./redis";
import { fakeRedis, type FakeRedis } from "./fake-redis.test-util";
import { chargeUsage, getUsage, studentTimeZone, usageRecorder } from "./usage";
import { tokensUsed } from "./tokens";

const NOW = Date.parse("2026-12-14T20:30:00Z"); // 01:30 on the 15th in Karachi
let redis: FakeRedis;

beforeEach(() => {
  redis = fakeRedis();
  __setUsageRedisForTests(redis);
  vi.mocked(getDailyAllowances).mockResolvedValue({
    "qwen-3.8-27b": { allowance: 50_000, activeStudents: 20, pool: 1_000_000 },
    "gpt-oss-120b": { allowance: 25_000, activeStudents: 20, pool: 500_000 },
  });
});
afterEach(() => {
  __setUsageRedisForTests(null);
  vi.restoreAllMocks();
});

describe("tokensUsed", () => {
  it("prefers the reported total (input + output incl. reasoning)", () => {
    expect(tokensUsed({ totalTokens: 1234, inputTokens: 1, outputTokens: 1 }, 99_999)).toBe(1234);
  });
  it("falls back to input + output, then to an estimate from the characters", () => {
    expect(tokensUsed({ totalTokens: undefined, inputTokens: 100, outputTokens: 50 }, 99_999)).toBe(150);
    expect(tokensUsed({ totalTokens: undefined, inputTokens: undefined, outputTokens: undefined }, 4001)).toBe(1001);
    expect(tokensUsed(undefined, 10)).toBe(3);
    expect(tokensUsed(undefined, 0)).toBe(0);
  });
});

describe("getUsage", () => {
  it("reads the caller's counters for their local day, with the computed allowances and local reset", async () => {
    redis.store.set("usage:user_a:qwen-3.8-27b:2026-12-15", 12_400);
    redis.store.set("usage:user_a:qwen-3.8-27b:2026-12-14", 99_999); // yesterday in Karachi
    redis.store.set("usage:user_b:gpt-oss-120b:2026-12-15", 7); // someone else
    const models = await getUsage("user_a", "Asia/Karachi", NOW);
    expect(models).toEqual([
      { modelId: "qwen-3.8-27b", label: "Qwen (fast responses)", used: 12_400, allowance: 50_000, resetAt: "2026-12-15T19:00:00.000Z" },
      { modelId: "gpt-oss-120b", label: "GPT (deeper analysis)", used: 0, allowance: 25_000, resetAt: "2026-12-15T19:00:00.000Z" },
    ]);
    expect(redis.mget).toHaveBeenCalledWith("usage:user_a:qwen-3.8-27b:2026-12-15", "usage:user_a:gpt-oss-120b:2026-12-15");
  });

  it("the same instant in UTC is still the 14th", async () => {
    redis.store.set("usage:user_a:qwen-3.8-27b:2026-12-14", 300);
    const [fast] = await getUsage("user_a", "UTC", NOW);
    expect(fast).toMatchObject({ used: 300, resetAt: "2026-12-15T00:00:00.000Z" });
  });

  it("treats unreadable counters as zero", async () => {
    redis.store.set("usage:user_a:qwen-3.8-27b:2026-12-14", "junk");
    const [fast] = await getUsage("user_a", "UTC", NOW);
    expect(fast.used).toBe(0);
  });
});

describe("chargeUsage", () => {
  it("INCRBYs the tokens on the caller's day key with a 48 h TTL and returns the new usage", async () => {
    const after = await chargeUsage("user_a", "gpt-oss-120b", 1500, "UTC", NOW);
    expect(redis.incrby).toHaveBeenCalledWith("usage:user_a:gpt-oss-120b:2026-12-14", 1500);
    expect(redis.expire).toHaveBeenCalledWith("usage:user_a:gpt-oss-120b:2026-12-14", 48 * 3600);
    expect(after).toEqual({
      modelId: "gpt-oss-120b",
      label: "GPT (deeper analysis)",
      used: 1500,
      allowance: 25_000,
      resetAt: "2026-12-15T00:00:00.000Z",
    });
    await chargeUsage("user_a", "gpt-oss-120b", 700.2, "UTC", NOW);
    expect(redis.store.get("usage:user_a:gpt-oss-120b:2026-12-14")).toBe(2201);
  });

  it("charges nothing for zero / invalid token counts", async () => {
    await expect(chargeUsage("user_a", "qwen-3.8-27b", 0, "UTC", NOW)).resolves.toBeNull();
    await expect(chargeUsage("user_a", "qwen-3.8-27b", Number.NaN, "UTC", NOW)).resolves.toBeNull();
    await expect(chargeUsage("user_a", "qwen-3.8-27b", -5, "UTC", NOW)).resolves.toBeNull();
    expect(redis.incrby).not.toHaveBeenCalled();
  });
});

describe("studentTimeZone", () => {
  it("a supplied zone is validated, remembered (30 days) and returned", async () => {
    await expect(studentTimeZone("user_a", "Asia/Karachi")).resolves.toBe("Asia/Karachi");
    expect(redis.store.get("usage-tz:user_a")).toBe("Asia/Karachi");
    expect(redis.ttl.get("usage-tz:user_a")).toBe(30 * 86_400);
  });

  it("an invalid supplied zone is UTC", async () => {
    await expect(studentTimeZone("user_a", "Not/AZone")).resolves.toBe("UTC");
  });

  it("without one, the remembered zone is used (else UTC)", async () => {
    await expect(studentTimeZone("user_a")).resolves.toBe("UTC");
    redis.store.set("usage-tz:user_a", "America/New_York");
    await expect(studentTimeZone("user_a")).resolves.toBe("America/New_York");
  });

  it("Redis failure: still answers", async () => {
    redis.fail();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(studentTimeZone("user_a", "Asia/Karachi")).resolves.toBe("Asia/Karachi");
    await expect(studentTimeZone("user_a")).resolves.toBe("UTC");
  });
});

describe("usageRecorder", () => {
  it("charges the model on the student's remembered day", async () => {
    redis.store.set("usage-tz:user_a", "Asia/Karachi");
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    try {
      await usageRecorder("user_a", "qwen-3.8-27b")(900);
    } finally {
      vi.useRealTimers();
    }
    expect(redis.store.get("usage:user_a:qwen-3.8-27b:2026-12-15")).toBe(900);
  });

  it("never throws (the generated content is already paid for)", async () => {
    redis.fail();
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(usageRecorder("user_a", "qwen-3.8-27b")(900)).resolves.toBeUndefined();
    expect(error).toHaveBeenCalled();
  });
});
