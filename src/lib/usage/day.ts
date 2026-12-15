// The student's day, for the daily token allowance: it starts at their local midnight.

const MAX_ZONE_LENGTH = 64;
const formatters = new Map<string, Intl.DateTimeFormat>();

function dateFormatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
    formatters.set(timeZone, f);
  }
  return f;
}

/** The IANA zone (canonical spelling) when Intl supports it, else null. */
export function validTimeZone(timeZone: unknown): string | null {
  if (typeof timeZone !== "string" || !timeZone || timeZone.length > MAX_ZONE_LENGTH) return null;
  try {
    return dateFormatter(timeZone).resolvedOptions().timeZone;
  } catch {
    return null;
  }
}

/** The IANA zone (canonical spelling) when Intl supports it, else "UTC". */
export function resolveTimeZone(timeZone: unknown): string {
  return validTimeZone(timeZone) ?? "UTC";
}

/** "YYYY-MM-DD": the calendar day of `ms` in `timeZone` (a zone from resolveTimeZone). */
export function dayKeyOf(ms: number, timeZone: string): string {
  const parts = dateFormatter(timeZone).formatToParts(ms);
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** Longer than any local day (25 h with DST, 24 h + a skipped day across the date line). */
const SEARCH_SPAN_MS = 50 * 3_600_000;

/**
 * ISO time of the first instant of the next local day in `timeZone`: local midnight, or the first
 * moment after it when DST skips midnight. A binary search on the day key, so every DST rule and
 * odd offset is handled by Intl itself.
 */
export function nextLocalMidnight(now: number, timeZone: string): string {
  const today = dayKeyOf(now, timeZone);
  let lo = now; // still today
  let hi = now + SEARCH_SPAN_MS; // a later day
  while (hi - lo > 1) {
    const mid = lo + Math.floor((hi - lo) / 2);
    if (dayKeyOf(mid, timeZone) === today) lo = mid;
    else hi = mid;
  }
  return new Date(hi).toISOString();
}
