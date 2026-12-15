// Tokens a call used, from the AI SDK result's usage (pure; safe to import anywhere).

/** Rough characters per token, for calls whose provider reported no usage. */
const CHARS_PER_TOKEN = 4;

type UsageLike = { totalTokens?: number; inputTokens?: number; outputTokens?: number } | undefined;

const count = (n: unknown): number | undefined => (typeof n === "number" && Number.isFinite(n) && n > 0 ? n : undefined);

/**
 * The result's `usage.totalTokens` (input + output, reasoning included), else input + output, else an
 * estimate from `fallbackChars` (prompt + output characters). Always taken from the call's own result,
 * never from which provider was configured first.
 */
export function tokensUsed(usage: UsageLike, fallbackChars: number): number {
  const total = count(usage?.totalTokens);
  if (total !== undefined) return Math.ceil(total);
  const parts = (count(usage?.inputTokens) ?? 0) + (count(usage?.outputTokens) ?? 0);
  if (parts > 0) return Math.ceil(parts);
  return Math.ceil(Math.max(0, fallbackChars) / CHARS_PER_TOKEN);
}
