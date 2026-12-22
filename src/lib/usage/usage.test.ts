import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("./allowance", () => ({ getDailyAllowances: vi.fn() }));

import { getDailyAllowances } from "./allowance";
import { __setUsageRedisForTests } from "./redis";
import { fakeRedis, type FakeRedis } from "./fake-redis.test-util";
import { getUsage, reserveUsage, studentTimeZone, usageMeter } from "./usage";
import { promptTokenBound, tokensUsed } from "./tokens";

const NOW = Date.parse("2026-12-14T20:30:00Z"); // 01:30 on the 15th in Karachi
const DAY = 86_400_000;
const HOUR = 3_600_000;
let redis: FakeRedis;

function allowances(fast = 50_000, deep = 25_000) {
  vi.mocked(getDailyAllowances).mockResolvedValue({
    "qwen-3.8-27b": { allowance: fast, activeStudents: 20, pool: 1_000_000 },
    "gpt-oss-120b": { allowance: deep, activeStudents: 20, pool: 500_000 },
  });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  redis = fakeRedis();
  __setUsageRedisForTests(redis);
  allowances();
});
afterEach(() => {
  __setUsageRedisForTests(null);
  vi.useRealTimers();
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

describe("promptTokenBound", () => {
  it("is the UTF-8 byte length / 3, rounded up", () => {
    expect(promptTokenBound("abc")).toBe(1);
    expect(promptTokenBound("abcd")).toBe(2);
    expect(promptTokenBound("\u0633\u0644\u0627\u0645")).toBe(3); // Urdu: 4 letters, 8 bytes
    expect(promptTokenBound("\u5b66\u4e60")).toBe(2); // CJK: 2 chars, 6 bytes
    expect(promptTokenBound("a", "\u00e9")).toBe(1); // several parts: 1 + 2 bytes
    expect(promptTokenBound("")).toBe(0);
  });
});

describe("studentTimeZone (stored on the server)", () => {
  it("the first valid zone becomes the student's zone, stored without expiry", async () => {
    await expect(studentTimeZone("user_a", "Asia/Karachi")).resolves.toBe("Asia/Karachi");
    expect(redis.store.get("usage-tz:user_a")).toEqual({ tz: "Asia/Karachi", changedAt: NOW });
    expect(redis.ttl.has("usage-tz:user_a")).toBe(false);
    // Later requests without a zone use the stored one.
    await expect(studentTimeZone("user_a")).resolves.toBe("Asia/Karachi");
  });

  it("nothing stored and no valid zone: UTC, and nothing is stored", async () => {
    await expect(studentTimeZone("user_a")).resolves.toBe("UTC");
    await expect(studentTimeZone("user_a", "Not/AZone")).resolves.toBe("UTC");
    expect(redis.store.has("usage-tz:user_a")).toBe(false);
  });

  it("a different zone within 7 days of the last accepted change is ignored", async () => {
    await studentTimeZone("user_a", "Asia/Karachi");
    vi.setSystemTime(NOW + 7 * DAY - 1);
    await expect(studentTimeZone("user_a", "America/New_York")).resolves.toBe("Asia/Karachi");
    expect(redis.store.get("usage-tz:user_a")).toEqual({ tz: "Asia/Karachi", changedAt: NOW });
  });

  it("a change after 7 days is accepted, and restarts the 7 days", async () => {
    await studentTimeZone("user_a", "Asia/Karachi");
    vi.setSystemTime(NOW + 7 * DAY);
    await expect(studentTimeZone("user_a", "America/New_York")).resolves.toBe("America/New_York");
    expect(redis.store.get("usage-tz:user_a")).toEqual({ tz: "America/New_York", changedAt: NOW + 7 * DAY });
    vi.setSystemTime(NOW + 8 * DAY);
    await expect(studentTimeZone("user_a", "Asia/Karachi")).resolves.toBe("America/New_York");
  });

  it("an invalid requested zone never replaces the stored one", async () => {
    await studentTimeZone("user_a", "Asia/Karachi");
    vi.setSystemTime(NOW + 30 * DAY);
    await expect(studentTimeZone("user_a", "Mars/Base")).resolves.toBe("Asia/Karachi");
  });

  it("two first requests racing: the first stored zone wins (SET NX)", async () => {
    redis.store.set("usage-tz:user_a", { tz: "Europe/Berlin", changedAt: NOW });
    vi.mocked(redis.get).mockResolvedValueOnce(null); // read before the other request stored
    await expect(studentTimeZone("user_a", "Asia/Karachi")).resolves.toBe("Europe/Berlin");
  });

  it("an older plain-string entry is read as a zone that may be changed", async () => {
    redis.store.set("usage-tz:user_a", "Asia/Karachi");
    await expect(studentTimeZone("user_a")).resolves.toBe("Asia/Karachi");
    await expect(studentTimeZone("user_a", "Europe/Berlin")).resolves.toBe("Europe/Berlin");
  });

  it("Redis unreachable: a safe UTC default, never throws", async () => {
    redis.fail(true);
    await expect(studentTimeZone("user_a", "Asia/Karachi")).resolves.toBe("UTC");
  });
});

describe("getUsage", () => {
  it("reads the caller's counters for their local day, with the computed allowances and local reset", async () => {
    redis.store.set("usage:user_a:qwen-3.8-27b:2026-12-15", 12_400);
    redis.store.set("usage:user_a:qwen-3.8-27b:2026-12-14", 99_999); // yesterday in Karachi
    redis.store.set("usage:user_b:gpt-oss-120b:2026-12-15", 7); // someone else
    const models = await getUsage("user_a", "Asia/Karachi");
    expect(models).toEqual([
      { modelId: "qwen-3.8-27b", label: "Qwen (fast responses)", used: 12_400, allowance: 50_000, resetAt: "2026-12-15T19:00:00.000Z" },
      { modelId: "gpt-oss-120b", label: "GPT (deeper analysis)", used: 0, allowance: 25_000, resetAt: "2026-12-15T19:00:00.000Z" },
    ]);
  });

  it("treats unreadable counters as zero", async () => {
    redis.store.set("usage:user_a:qwen-3.8-27b:2026-12-14", "junk");
    const [fast] = await getUsage("user_a", "UTC");
    expect(fast.used).toBe(0);
  });

  it("Redis unreachable: [] instead of throwing, so a caller fails closed rather than crashing", async () => {
    redis.fail(true);
    await expect(getUsage("user_a", "UTC")).resolves.toEqual([]);
  });
});

describe("reserveUsage", () => {
  const KEY = "usage:user_a:gpt-oss-120b:2026-12-14";

  it("reserves the estimate atomically (MULTI INCRBY + EXPIRE 72 h) and returns a lease", async () => {
    const r = await reserveUsage("user_a", "gpt-oss-120b", 3_000, "UTC");
    expect(r.ok).toBe(true);
    expect(r.usage).toMatchObject({ modelId: "gpt-oss-120b", used: 3_000, allowance: 25_000, resetAt: "2026-12-15T00:00:00.000Z" });
    expect(redis.store.get(KEY)).toBe(3_000);
    expect(redis.ttl.get(KEY)).toBe(72 * 3600);
    expect(redis.multi).toHaveBeenCalled();
    expect(redis.incrby).not.toHaveBeenCalled(); // never a bare INCRBY outside the transaction
  });

  it("commit reconciles down (actual < estimate) and up (actual > estimate), once", async () => {
    const a = await reserveUsage("user_a", "gpt-oss-120b", 3_000, "UTC");
    if (!a.ok) throw new Error("blocked");
    await expect(a.lease.commit(1_200)).resolves.toMatchObject({ used: 1_200 });
    expect(redis.store.get(KEY)).toBe(1_200);
    await a.lease.commit(99_999); // settled already: ignored
    await a.lease.release(); // ditto
    expect(redis.store.get(KEY)).toBe(1_200);

    const b = await reserveUsage("user_a", "gpt-oss-120b", 1_000, "UTC");
    if (!b.ok) throw new Error("blocked");
    await expect(b.lease.commit(4_000)).resolves.toMatchObject({ used: 5_200 });
    expect(redis.store.get(KEY)).toBe(5_200);
  });

  it("release gives the whole reservation back (failure before any output)", async () => {
    redis.store.set(KEY, 500);
    const r = await reserveUsage("user_a", "gpt-oss-120b", 3_000, "UTC");
    if (!r.ok) throw new Error("blocked");
    expect(redis.store.get(KEY)).toBe(3_500);
    await r.lease.release();
    expect(redis.store.get(KEY)).toBe(500);
  });

  it("over the allowance: the estimate is taken back and the reservation is refused", async () => {
    redis.store.set(KEY, 24_000);
    const r = await reserveUsage("user_a", "gpt-oss-120b", 3_000, "UTC");
    expect(r.ok).toBe(false);
    expect(r.usage).toMatchObject({ used: 24_000, allowance: 25_000 });
    expect(redis.store.get(KEY)).toBe(24_000);
  });

  it("N concurrent reservations with room for one: exactly one proceeds", async () => {
    allowances(50_000, 5_000);
    const results = await Promise.all(Array.from({ length: 8 }, () => reserveUsage("user_a", "gpt-oss-120b", 4_000, "UTC")));
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(redis.store.get(KEY)).toBe(4_000);
  });

  it("fails closed when the model has no allowance entry", async () => {
    vi.mocked(getDailyAllowances).mockResolvedValue({} as never);
    const r = await reserveUsage("user_a", "gpt-oss-120b", 10, "UTC");
    expect(r.ok).toBe(false);
    expect(redis.store.get(KEY) ?? 0).toBe(0);
  });

  it("settling never throws (logged)", async () => {
    const r = await reserveUsage("user_a", "gpt-oss-120b", 3_000, "UTC");
    if (!r.ok) throw new Error("blocked");
    redis.fail();
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(r.lease.commit(10)).resolves.toBeNull();
    expect(error).toHaveBeenCalled();
  });

  it("usageMeter reserves for its model and reports each commit", async () => {
    const onCommit = vi.fn();
    const meter = usageMeter("user_a", "qwen-3.8-27b", "UTC", onCommit);
    const r = await meter.reserve(800);
    if (!r.ok) throw new Error("blocked");
    await r.lease.commit(120);
    expect(onCommit).toHaveBeenCalledWith(expect.objectContaining({ modelId: "qwen-3.8-27b", used: 120 }));
  });
});

describe("time-zone hopping (Kiritimati UTC+14 -> Etc/GMT+12 UTC-12)", () => {
  // 2026-12-14 00:30 in Kiritimati = 2026-12-13 10:30Z
  const T0 = Date.parse("2026-12-13T10:30:00Z");

  it("the stored zone holds, so day D can't be reached again from the far side of the date line", async () => {
    vi.setSystemTime(T0);
    allowances(50_000, 25_000);
    const zone = await studentTimeZone("user_a", "Pacific/Kiritimati");
    const r = await reserveUsage("user_a", "qwen-3.8-27b", 50_000, zone);
    if (!r.ok) throw new Error("blocked");
    await r.lease.commit(50_000);

    // 49 h later it is still 2026-12-14 in Etc/GMT+12; the student asks for that zone.
    vi.setSystemTime(T0 + 49 * HOUR);
    expect(await studentTimeZone("user_a", "Etc/GMT+12")).toBe("Pacific/Kiritimati");
  });

  it("and the 72 h counter outlives the 50 h a day key stays reachable (TTL enforced by the fake)", async () => {
    vi.setSystemTime(T0);
    const r = await reserveUsage("user_a", "qwen-3.8-27b", 50_000, "Pacific/Kiritimati");
    if (!r.ok) throw new Error("blocked");
    await r.lease.commit(50_000);
    // Even read under the other zone 49 h later, day 2026-12-14 still shows its usage.
    vi.setSystemTime(T0 + 49 * HOUR);
    const [fast] = await getUsage("user_a", "Etc/GMT+12");
    expect(fast.used).toBe(50_000);
    const blocked = await reserveUsage("user_a", "qwen-3.8-27b", 100, "Etc/GMT+12");
    expect(blocked.ok).toBe(false);
    // The fake really expires keys: 72 h after the last write (the refused reservation at +49 h) it is gone.
    vi.setSystemTime(T0 + 49 * HOUR + 72 * HOUR - 1);
    await getUsage("user_a", "UTC");
    expect(redis.store.has("usage:user_a:qwen-3.8-27b:2026-12-14")).toBe(true);
    vi.setSystemTime(T0 + 49 * HOUR + 72 * HOUR);
    expect(redis.store.has("usage:user_a:qwen-3.8-27b:2026-12-14")).toBe(true); // not swept until touched
    await getUsage("user_a", "Etc/GMT+12");
    expect(redis.store.has("usage:user_a:qwen-3.8-27b:2026-12-14")).toBe(false);
  });
});
