// Per-student daily token usage per chat model, counted in Upstash on the student's local day.
// Tokens are RESERVED (an upper-bound estimate) before every provider call and reconciled after it,
// so parallel requests can't all pass a check that only one of them fits under.
import { MODEL_IDS, MODEL_LABELS, type ModelId } from "@/lib/ai/model-ids";
import { getDailyAllowances } from "./allowance";
import { dayKeyOf, nextLocalMidnight, validTimeZone } from "./day";
import { usageRedis } from "./redis";
import type { ModelUsage, ReserveResult, TokenMeter, UsageLease } from "./types";

/**
 * Longer than the 50 h during which any calendar day is current somewhere (UTC+14 to UTC-12), so a
 * day's counter can never expire while some zone could still read it.
 */
const USAGE_TTL_SECONDS = 72 * 3600;
/** A student's zone can change at most once per this long. */
const TIME_ZONE_CHANGE_MS = 7 * 86_400_000;

const usageKey = (userId: string, modelId: ModelId, dayKey: string) => `usage:${userId}:${modelId}:${dayKey}`;
const timeZoneKey = (userId: string) => `usage-tz:${userId}`;

const toCount = (v: unknown): number => {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) && n > 0 ? n : 0;
};

type StoredZone = { tz: string; changedAt: number };

function parseZone(raw: unknown): StoredZone | null {
  // An older entry is a bare zone string: readable, and changeable straight away.
  if (typeof raw === "string") {
    const tz = validTimeZone(raw);
    return tz ? { tz, changedAt: 0 } : null;
  }
  const v = raw as Partial<StoredZone> | null;
  const tz = validTimeZone(v?.tz);
  return tz && typeof v?.changedAt === "number" && Number.isFinite(v.changedAt) ? { tz, changedAt: v.changedAt } : null;
}

/**
 * The student's time zone, kept on the server (no expiry): the first valid zone seen becomes theirs;
 * a different valid zone is accepted only 7 days or more after the last accepted change, otherwise
 * ignored. Without a stored zone and without a valid requested one: UTC (nothing stored).
 * Every day key and reset comes from this zone, so hopping across the date line gains nothing.
 */
export async function studentTimeZone(userId: string, requested?: unknown, now: number = Date.now()): Promise<string> {
  try {
    const redis = usageRedis();
    const key = timeZoneKey(userId);
    const stored = parseZone(await redis.get(key));
    const wanted = validTimeZone(requested);
    if (!stored) {
      if (!wanted) return "UTC";
      if ((await redis.set(key, { tz: wanted, changedAt: now }, { nx: true })) === "OK") return wanted;
      return parseZone(await redis.get(key))?.tz ?? "UTC"; // another request stored first: its zone wins
    }
    if (wanted && wanted !== stored.tz && now - stored.changedAt >= TIME_ZONE_CHANGE_MS) {
      await redis.set(key, { tz: wanted, changedAt: now });
      return wanted;
    }
    return stored.tz;
  } catch {
    // Redis unreachable: a safe default, not a correctness issue -- getUsage/usageMeter fail closed
    // on the same outage regardless of which zone this picks.
    return "UTC";
  }
}

/**
 * Both models' usage today (the student's local day) for this student only. Returns `[]` instead of
 * throwing when Redis can't be reached, so a caller's "no entry for this model" check (fail closed,
 * never treated as a free allowance) is the single place that decides what the student sees.
 */
export async function getUsage(userId: string, timeZone: string, now: number = Date.now()): Promise<ModelUsage[]> {
  const dayKey = dayKeyOf(now, timeZone);
  const resetAt = nextLocalMidnight(now, timeZone);
  let allowances: Awaited<ReturnType<typeof getDailyAllowances>>;
  let used: unknown[];
  try {
    [allowances, used] = await Promise.all([
      getDailyAllowances(now),
      usageRedis().mget<unknown[]>(...MODEL_IDS.map((id) => usageKey(userId, id, dayKey))),
    ]);
  } catch {
    return [];
  }
  return MODEL_IDS.map((modelId, i) => ({
    modelId,
    label: MODEL_LABELS[modelId],
    used: toCount(used[i]),
    allowance: allowances[modelId]?.allowance ?? 0,
    resetAt,
  }));
}

/** INCRBY (may be negative) and EXPIRE in one MULTI/EXEC; returns the new total. */
async function addTokens(key: string, tokens: number): Promise<number> {
  const [total] = await usageRedis().multi().incrby(key, tokens).expire(key, USAGE_TTL_SECONDS).exec<[number, number]>();
  return Number(total);
}

const wholeTokens = (n: number) => (Number.isFinite(n) && n > 0 ? Math.ceil(n) : 0);

/**
 * Reserves `estimate` tokens (an upper bound for the call) on the student's day for the model. If the
 * new total exceeds the allowance, the estimate is taken back and the reservation refused; a model
 * without an allowance entry is refused too (fail closed). The lease must then be settled exactly
 * once: `commit(actual)` reconciles by (actual - estimate), `release()` returns the whole estimate.
 * Settling never throws (a failure is logged).
 */
export async function reserveUsage(
  userId: string,
  modelId: ModelId,
  estimate: number,
  timeZone: string,
  now: number = Date.now(),
): Promise<ReserveResult> {
  const reserved = wholeTokens(estimate);
  const key = usageKey(userId, modelId, dayKeyOf(now, timeZone));
  const resetAt = nextLocalMidnight(now, timeZone);
  const allowance = (await getDailyAllowances(now))[modelId]?.allowance;
  const snapshot = (used: number): ModelUsage => ({
    modelId,
    label: MODEL_LABELS[modelId],
    used: Math.max(0, used),
    allowance: allowance ?? 0,
    resetAt,
  });
  if (!allowance || allowance <= 0) return { ok: false, usage: snapshot(0) };

  const total = await addTokens(key, reserved);
  if (total > allowance) {
    await addTokens(key, -reserved);
    return { ok: false, usage: snapshot(total - reserved) };
  }

  let settled = false;
  const settle = async (delta: number): Promise<ModelUsage | null> => {
    try {
      return snapshot(await addTokens(key, delta));
    } catch (err) {
      console.error("[usage] failed to settle a token reservation", { modelId, error: (err as Error)?.name });
      return null;
    }
  };
  const lease: UsageLease = {
    reserved,
    async commit(actualTokens) {
      if (settled) return null;
      settled = true;
      return settle(wholeTokens(actualTokens) - reserved);
    },
    async release() {
      if (settled) return;
      settled = true;
      await settle(-reserved);
    },
  };
  return { ok: true, lease, usage: snapshot(total) };
}

/**
 * A TokenMeter for one student and model (generation features, the router): each `reserve` goes
 * through reserveUsage; `onCommit` receives the usage after each committed call.
 */
export function usageMeter(
  userId: string,
  modelId: ModelId,
  timeZone: string,
  onCommit?: (usage: ModelUsage) => void,
): TokenMeter {
  return {
    async reserve(estimate) {
      const result = await reserveUsage(userId, modelId, estimate, timeZone);
      if (!result.ok || !onCommit) return result;
      const { lease } = result;
      return {
        ...result,
        lease: {
          reserved: lease.reserved,
          release: () => lease.release(),
          async commit(actual) {
            const after = await lease.commit(actual);
            if (after) onCommit(after);
            return after;
          },
        },
      };
    },
  };
}
