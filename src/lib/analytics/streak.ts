// src/lib/analytics/streak.ts
export function dayKey(d: Date | string): string {
  return new Date(d).toISOString().slice(0, 10);
}

// Build the last N day-keys (oldest → newest), e.g. ["2026-03-08", "2026-03-09", "2026-03-10"].
export function lastNDays(n: number): string[] {
  const out: string[] = [];
  const today = new Date();
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(today);
    d.setUTCDate(d.getUTCDate() - i);
    out.push(dayKey(d));
  }
  return out;
}

// Midnight UTC, (days-1) days before today — the inclusive start of an N-day window ending today.
export function startOfWindow(days: number): Date {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() - (days - 1));
  return d;
}

// Current + longest streak of consecutive active days from a set of day-keys.
export function computeStreak(dayKeys: Iterable<string>): {
  current: number;
  longest: number;
  activeDays: number;
} {
  const daySet = new Set(dayKeys);
  if (daySet.size === 0) return { current: 0, longest: 0, activeDays: 0 };
  const days = [...daySet].sort();

  let longest = 1;
  let run = 1;
  for (let i = 1; i < days.length; i++) {
    const prev = new Date(days[i - 1] + "T00:00:00Z");
    const cur = new Date(days[i] + "T00:00:00Z");
    const gap = Math.round((cur.getTime() - prev.getTime()) / 86400000);
    run = gap === 1 ? run + 1 : 1;
    if (run > longest) longest = run;
  }

  let current = 0;
  const cursor = new Date();
  if (!daySet.has(dayKey(cursor))) cursor.setUTCDate(cursor.getUTCDate() - 1);
  while (daySet.has(dayKey(cursor))) {
    current++;
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }

  return { current, longest, activeDays: daySet.size };
}
