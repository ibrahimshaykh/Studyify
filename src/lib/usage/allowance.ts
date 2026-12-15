// The automatic per-student daily token allowance: the providers' daily capacity shared between the
// students who are actually using chat, computed once per UTC day and cached in Upstash.
import { MODEL_IDS, type ModelId } from "@/lib/ai/model-ids";
import { configuredProviders, type ProviderName } from "@/lib/ai/models";
import { ChatMessage } from "@/models/chat-message.model";
import { usageRedis } from "./redis";

const DAY_MS = 86_400_000;
const CACHE_TTL_SECONDS = 48 * 3600;
/** After a Redis failure the in-process result is reused this long before Redis is tried again. */
const FALLBACK_MEMO_MS = 60_000;

/** A student is active with at least one chat message of their own in this many days. */
export const ACTIVE_WINDOW_DAYS = 6;

/**
 * Default daily token capacity per provider (free tiers, measured 2026-12; see .env.local.example).
 * Groq: per model. Cloudflare and Gemini: one pool shared by both chat models.
 */
export const POOL_DEFAULTS = { groqFast: 5_500_000, groqDeep: 5_500_000, cloudflare: 200_000, gemini: 2_750_000 };
const BOUND_DEFAULTS = { minPerStudent: 5_000, maxPerStudent: 100_000, minStudents: 5 };

/** Env var holding the model's Groq pool. */
const GROQ_POOL_ENV: Record<ModelId, { name: string; fallback: number }> = {
  "qwen-3.8-27b": { name: "POOL_TOKENS_GROQ_FAST", fallback: POOL_DEFAULTS.groqFast },
  "gpt-oss-120b": { name: "POOL_TOKENS_GROQ_DEEP", fallback: POOL_DEFAULTS.groqDeep },
};

/** A whole-number env value (>= `min`), else `fallback`. */
function envInt(name: string, fallback: number, min: number): number {
  const raw = process.env[name]?.trim();
  if (!raw || !/^\d+$/.test(raw)) return fallback;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n >= min ? n : fallback;
}
const positiveInt = (name: string, fallback: number) => envInt(name, fallback, 1);
/** Pool sizes may be 0, so the operator can zero out a provider. */
const poolSize = (name: string, fallback: number) => envInt(name, fallback, 0);

export type AllowanceBounds = { minPerStudent: number; maxPerStudent: number; minStudents: number };

/** clamp(floor(pool / max(activeStudents, minStudents)), minPerStudent, maxPerStudent). */
export function computeDailyAllowance({
  poolTokensPerDay,
  activeStudents,
  minPerStudent,
  maxPerStudent,
  minStudents,
}: AllowanceBounds & { poolTokensPerDay: number; activeStudents: number }): number {
  const share = Math.floor(poolTokensPerDay / Math.max(activeStudents, minStudents, 1));
  return Math.min(Math.max(share, minPerStudent), maxPerStudent);
}

/** Operator bounds (server env only), validated; a min above the max is lowered to the max. */
export function allowanceBounds(): AllowanceBounds {
  const maxPerStudent = positiveInt("ALLOWANCE_MAX_PER_STUDENT", BOUND_DEFAULTS.maxPerStudent);
  const minPerStudent = Math.min(positiveInt("ALLOWANCE_MIN_PER_STUDENT", BOUND_DEFAULTS.minPerStudent), maxPerStudent);
  const minStudents = positiveInt("ALLOWANCE_MIN_STUDENTS", BOUND_DEFAULTS.minStudents);
  return { minPerStudent, maxPerStudent, minStudents };
}

/**
 * The model's daily token pool: its Groq pool, plus an equal share of the Cloudflare and Gemini pools
 * (each shared by both models, so the two meters never count the same capacity twice). A provider
 * without credentials contributes nothing.
 */
export function poolTokensPerDay(modelId: ModelId, providers: Record<ProviderName, boolean>): number {
  const groq = GROQ_POOL_ENV[modelId];
  const share = (n: number) => Math.floor(n / MODEL_IDS.length);
  return (
    (providers.groq ? poolSize(groq.name, groq.fallback) : 0) +
    (providers.cloudflare ? share(poolSize("POOL_TOKENS_CLOUDFLARE", POOL_DEFAULTS.cloudflare)) : 0) +
    (providers.gemini ? share(poolSize("POOL_TOKENS_GEMINI", POOL_DEFAULTS.gemini)) : 0)
  );
}

/**
 * Distinct students with at least one user message in the last ACTIVE_WINDOW_DAYS days. A cross-user
 * aggregate by design: only the count leaves this function.
 */
export async function countActiveStudents(now: number): Promise<number> {
  const since = new Date(now - ACTIVE_WINDOW_DAYS * DAY_MS);
  const ids = await ChatMessage.distinct("userId", { role: "user", createdAt: { $gte: since } });
  return ids.length;
}

export type DailyAllowance = { allowance: number; activeStudents: number; pool: number };
export type DailyAllowances = Record<ModelId, DailyAllowance>;

const cacheKey = (modelId: ModelId, utcDate: string) => `allowance:${modelId}:${utcDate}`;

const isCount = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;

function parseCached(value: unknown): DailyAllowance | null {
  const v = value as Partial<DailyAllowance> | null;
  if (!v || typeof v !== "object" || !isCount(v.allowance) || v.allowance <= 0) return null;
  if (!isCount(v.activeStudents) || !isCount(v.pool)) return null;
  return { allowance: v.allowance, activeStudents: v.activeStudents, pool: v.pool };
}

let memo: { utcDate: string; until: number; values: DailyAllowances } | null = null;
/** The computation in flight, so concurrent first requests of the day share it. */
let pending: { utcDate: string; promise: Promise<DailyAllowances> } | null = null;

/** Test seam: forget the in-process memo (as a fresh server instance would). */
export function __resetAllowanceCacheForTests(): void {
  memo = null;
  pending = null;
}

async function compute(now: number): Promise<DailyAllowances> {
  const activeStudents = await countActiveStudents(now);
  const bounds = allowanceBounds();
  const providers = configuredProviders();
  const out = {} as DailyAllowances;
  for (const id of MODEL_IDS) {
    const pool = poolTokensPerDay(id, providers);
    out[id] = { allowance: computeDailyAllowance({ poolTokensPerDay: pool, activeStudents, ...bounds }), activeStudents, pool };
  }
  return out;
}

/**
 * Today's (UTC) allowance per chat model, the same for every student all day. The first request of
 * the UTC day computes it and stores it with SET NX; a concurrent computation that loses the race
 * adopts the stored value. If Redis fails the value is computed in-process (and retried later).
 */
export async function getDailyAllowances(now: number = Date.now()): Promise<DailyAllowances> {
  const utcDate = new Date(now).toISOString().slice(0, 10);
  if (memo && memo.utcDate === utcDate && now < memo.until) return memo.values;
  if (pending?.utcDate === utcDate) return pending.promise;
  const promise = loadAllowances(now, utcDate).finally(() => {
    if (pending?.promise === promise) pending = null;
  });
  pending = { utcDate, promise };
  return promise;
}

async function loadAllowances(now: number, utcDate: string): Promise<DailyAllowances> {
  const endOfUtcDay = Date.parse(`${utcDate}T00:00:00.000Z`) + DAY_MS;
  const keys = MODEL_IDS.map((id) => cacheKey(id, utcDate));
  const remember = (values: DailyAllowances, cachedInRedis: boolean) => {
    memo = { utcDate, until: cachedInRedis ? endOfUtcDay : Math.min(now + FALLBACK_MEMO_MS, endOfUtcDay), values };
    return values;
  };
  const redisDown = (err: unknown) =>
    console.warn("[usage] allowance cache unavailable; computing in-process", { error: (err as Error)?.name });

  let cached: (DailyAllowance | null)[];
  try {
    cached = (await usageRedis().mget<unknown[]>(...keys)).map(parseCached);
  } catch (err) {
    redisDown(err);
    return remember(await compute(now), false);
  }
  if (cached.every(Boolean)) {
    return remember(Object.fromEntries(MODEL_IDS.map((id, i) => [id, cached[i]!])) as DailyAllowances, true);
  }

  const computed = await compute(now);
  const values = { ...computed };
  try {
    const redis = usageRedis();
    for (const [i, id] of MODEL_IDS.entries()) {
      if (cached[i]) {
        values[id] = cached[i]!;
        continue;
      }
      if ((await redis.set(keys[i], computed[id], { nx: true, ex: CACHE_TTL_SECONDS })) === "OK") continue;
      // Another instance stored first: its value wins. If what is stored can't be read, replace it.
      const winner = parseCached(await redis.get(keys[i]));
      if (winner) values[id] = winner;
      else await redis.set(keys[i], computed[id], { ex: CACHE_TTL_SECONDS });
    }
  } catch (err) {
    redisDown(err);
    return remember(values, false);
  }
  return remember(values, true);
}
