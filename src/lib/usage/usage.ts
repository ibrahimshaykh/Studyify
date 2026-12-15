// Per-student daily token usage per chat model, counted in Upstash on the student's local day.
import { MODEL_IDS, MODEL_LABELS, type ModelId } from "@/lib/ai/model-ids";
import { getDailyAllowances } from "./allowance";
import { dayKeyOf, nextLocalMidnight, resolveTimeZone } from "./day";
import { usageRedis } from "./redis";
import type { ModelUsage } from "./types";

const USAGE_TTL_SECONDS = 48 * 3600;
const TIME_ZONE_TTL_SECONDS = 30 * 86_400;

const usageKey = (userId: string, modelId: ModelId, dayKey: string) => `usage:${userId}:${modelId}:${dayKey}`;
const timeZoneKey = (userId: string) => `usage-tz:${userId}`;

const toCount = (v: unknown): number => {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) && n > 0 ? n : 0;
};

/**
 * The student's time zone: a supplied zone is validated (else UTC) and remembered for the routes
 * that don't send one (quizzes, summaries, insights); without one, the remembered zone, else UTC.
 * A student switching zones gains at most one partial day, which is accepted.
 */
export async function studentTimeZone(userId: string, supplied?: unknown): Promise<string> {
  const redis = usageRedis();
  if (supplied !== undefined) {
    const timeZone = resolveTimeZone(supplied);
    try {
      await redis.set(timeZoneKey(userId), timeZone, { ex: TIME_ZONE_TTL_SECONDS });
    } catch (err) {
      console.warn("[usage] could not remember the time zone", { error: (err as Error)?.name });
    }
    return timeZone;
  }
  try {
    return resolveTimeZone(await redis.get<string>(timeZoneKey(userId)));
  } catch (err) {
    console.warn("[usage] could not read the time zone", { error: (err as Error)?.name });
    return "UTC";
  }
}

/** Both models' usage today (the student's local day) for this student only. */
export async function getUsage(userId: string, timeZone: string, now: number = Date.now()): Promise<ModelUsage[]> {
  const dayKey = dayKeyOf(now, timeZone);
  const resetAt = nextLocalMidnight(now, timeZone);
  const [allowances, used] = await Promise.all([
    getDailyAllowances(now),
    usageRedis().mget<unknown[]>(...MODEL_IDS.map((id) => usageKey(userId, id, dayKey))),
  ]);
  return MODEL_IDS.map((modelId, i) => ({
    modelId,
    label: MODEL_LABELS[modelId],
    used: toCount(used[i]),
    allowance: allowances[modelId].allowance,
    resetAt,
  }));
}

/** Adds `tokens` to today's counter for the model; returns the model's usage after it (null when nothing was charged). */
export async function chargeUsage(
  userId: string,
  modelId: ModelId,
  tokens: number,
  timeZone: string,
  now: number = Date.now(),
): Promise<ModelUsage | null> {
  if (!Number.isFinite(tokens) || tokens <= 0) return null;
  const key = usageKey(userId, modelId, dayKeyOf(now, timeZone));
  const redis = usageRedis();
  const used = await redis.incrby(key, Math.ceil(tokens));
  await redis.expire(key, USAGE_TTL_SECONDS);
  const allowances = await getDailyAllowances(now);
  return {
    modelId,
    label: MODEL_LABELS[modelId],
    used,
    allowance: allowances[modelId].allowance,
    resetAt: nextLocalMidnight(now, timeZone),
  };
}

/**
 * A charge callback for AI work done on the student's behalf outside chat (quizzes, summaries,
 * insights), on their remembered local day. Never throws: a failed charge is only logged.
 */
export function usageRecorder(userId: string, modelId: ModelId): (tokens: number) => Promise<void> {
  return async (tokens) => {
    try {
      await chargeUsage(userId, modelId, tokens, await studentTimeZone(userId));
    } catch (err) {
      console.error("[usage] failed to record usage", { modelId, error: (err as Error)?.name });
    }
  };
}
