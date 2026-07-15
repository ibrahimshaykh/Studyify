# Studify Analytics (Phase 6 of 7) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a signed-in user see their usage stats (notes, chats, summaries, quizzes), a 14-day activity chart, a study streak, and an AI-generated "study coach" insight blurb.

**Architecture:** The old app computed analytics by loading every note/conversation/summary/quiz document into Node and reducing them in JavaScript — an anti-pattern flagged explicitly in this rewrite's design spec. This phase replaces that with **MongoDB aggregation pipelines**: each collection is queried once via `$facet` (totals, a 14-day daily bucket, and the full set of "active days" for streak calculation, all computed inside MongoDB), so nothing beyond small, pre-aggregated result documents ever crosses into Node. The streak/date-bucketing math itself (which day-keys are "the last 14 days," how a consecutive-day streak is computed from a set of day-keys) is small, pure, and fine to do in JS — the old app got that part right; it's the "load every document" part that's replaced.

**Tech Stack:** MongoDB aggregation (`$facet`, `$group`, `$dateToString`), `chatComplete` (Phase 4/5) for the AI insights blurb, `recharts` for the activity chart.

## Global Constraints

- **No `.find()` + JS-side `.reduce()`/`.length` over a full collection for anything account-wide.** Every total, count, or sum crosses the Mongoose boundary already aggregated. The only per-document JS work allowed is the small, bounded "active day set → streak" calculation, which operates on at most ~365 day-strings, not documents.
- Date bucketing uses UTC (`$dateToString` with `timezone: "UTC"`) consistently, matching the JS-side `dayKey`/streak helpers, so a day computed in the aggregation pipeline and a day computed in JS never disagree by a timezone offset.
- `Conversation` activity uses `createdAt` for the daily activity chart (when the chat was started) but `updatedAt` for the streak's "active day" set (so returning to an existing conversation still counts as activity that day) — this distinction from the old app is deliberate and preserved.
- The AI insights endpoint is rate-limited (`insightsRatelimit`, from the shared factory) — it's an AI call like chat/summaries/quizzes.
- No Mongoose schema field is named `model` anywhere (no new models in this phase, but any touched code must continue to respect this).
- File structure: `src/lib/analytics/streak.ts` (pure date/streak logic), `src/lib/analytics/aggregate.ts` (per-collection aggregation queries), `src/app/api/analytics/**`, `src/app/(dashboard)/analytics/**`.

---

### Task 1: Date bucketing and streak calculation (pure logic)

**Files:**
- Create: `src/lib/analytics/streak.ts`
- Test: `src/lib/analytics/streak.test.ts`

**Interfaces:**
- Consumes: nothing new.
- Produces: `dayKey(d: Date | string): string`, `lastNDays(n: number): string[]`, `startOfWindow(days: number): Date`, `computeStreak(dayKeys: Iterable<string>): { current: number; longest: number; activeDays: number }`, used by Task 2 (aggregation) and Task 3 (the route).

- [ ] **Step 1: Write the failing tests**

```typescript
// src/lib/analytics/streak.test.ts
import { describe, it, expect, vi, afterEach } from "vitest";
import { dayKey, lastNDays, startOfWindow, computeStreak } from "./streak";

describe("dayKey", () => {
  it("formats a date as YYYY-MM-DD in UTC", () => {
    expect(dayKey(new Date("2026-03-05T23:30:00Z"))).toBe("2026-03-05");
  });

  it("accepts a date string", () => {
    expect(dayKey("2026-01-01T00:00:00.000Z")).toBe("2026-01-01");
  });
});

describe("lastNDays", () => {
  afterEach(() => vi.useRealTimers());

  it("returns n day-keys ending today, oldest first", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-03-10T12:00:00Z"));
    expect(lastNDays(3)).toEqual(["2026-03-08", "2026-03-09", "2026-03-10"]);
  });
});

describe("startOfWindow", () => {
  it("returns midnight UTC, (days-1) days before today", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-03-10T15:45:00Z"));
    const start = startOfWindow(3);
    expect(dayKey(start)).toBe("2026-03-08");
    expect(start.getUTCHours()).toBe(0);
    vi.useRealTimers();
  });
});

describe("computeStreak", () => {
  afterEach(() => vi.useRealTimers());

  it("returns all zeros for an empty set", () => {
    expect(computeStreak([])).toEqual({ current: 0, longest: 0, activeDays: 0 });
  });

  it("computes the longest run of consecutive days regardless of recency", () => {
    const result = computeStreak(["2026-01-01", "2026-01-02", "2026-01-03", "2026-01-10"]);
    expect(result.longest).toBe(3);
    expect(result.activeDays).toBe(4);
  });

  it("computes the current streak counting back from today", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-03-10T12:00:00Z"));
    const result = computeStreak(["2026-03-08", "2026-03-09", "2026-03-10"]);
    expect(result.current).toBe(3);
  });

  it("still counts a streak that ended yesterday (today not logged yet)", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-03-10T12:00:00Z"));
    const result = computeStreak(["2026-03-08", "2026-03-09"]);
    expect(result.current).toBe(2);
  });

  it("returns a current streak of 0 if the most recent activity was 2+ days ago", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-03-10T12:00:00Z"));
    const result = computeStreak(["2026-03-05"]);
    expect(result.current).toBe(0);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test`
Expected: FAIL — `./streak` does not exist.

- [ ] **Step 3: Implement**

```typescript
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
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test`
Expected: PASS — all tests pass.

- [ ] **Step 5: Run the full suite and build**

Run: `npm test && npm run build`
Expected: all tests pass, build succeeds.

- [ ] **Step 6: Commit**

```bash
git add src/lib/analytics/streak.ts src/lib/analytics/streak.test.ts
git commit -m "feat: add pure date-bucketing and streak-calculation logic for analytics"
```

---

### Task 2: Aggregation-pipeline stats per collection

**Files:**
- Create: `src/lib/analytics/aggregate.ts`
- Test: `src/lib/analytics/aggregate.test.ts`

**Interfaces:**
- Consumes: `Note`/`Conversation`/`Summary`/`Quiz`/`Chunk` models (Phase 1), `startOfWindow` (Task 1).
- Produces: `getNoteStats`, `getConversationStats`, `getSummaryStats`, `getQuizStats`, `getChunkStats` (all `(userId: string) => Promise<...>`), used by Task 3/4's routes.

- [ ] **Step 1: Write the failing tests**

```typescript
// src/lib/analytics/aggregate.test.ts
import { describe, it, expect, vi, beforeEach } from "vitest";

const noteAggregateMock = vi.fn();
vi.mock("@/models/note.model", () => ({ Note: { aggregate: (...args: unknown[]) => noteAggregateMock(...args) } }));

const conversationAggregateMock = vi.fn();
vi.mock("@/models/conversation.model", () => ({
  Conversation: { aggregate: (...args: unknown[]) => conversationAggregateMock(...args) },
}));

const summaryAggregateMock = vi.fn();
vi.mock("@/models/summary.model", () => ({
  Summary: { aggregate: (...args: unknown[]) => summaryAggregateMock(...args) },
}));

const quizAggregateMock = vi.fn();
vi.mock("@/models/quiz.model", () => ({ Quiz: { aggregate: (...args: unknown[]) => quizAggregateMock(...args) } }));

const chunkAggregateMock = vi.fn();
const chunkCountMock = vi.fn();
vi.mock("@/models/chunk.model", () => ({
  Chunk: {
    aggregate: (...args: unknown[]) => chunkAggregateMock(...args),
    countDocuments: (...args: unknown[]) => chunkCountMock(...args),
  },
}));

describe("getNoteStats", () => {
  beforeEach(() => vi.clearAllMocks());

  it("uses a single $facet aggregation, not find()+reduce", async () => {
    noteAggregateMock.mockResolvedValue([
      {
        totals: [{ _id: null, count: 5, storageBytes: 12345 }],
        daily: [{ _id: "2026-03-10", count: 2 }],
        activeDays: [{ _id: "2026-03-09" }, { _id: "2026-03-10" }],
      },
    ]);

    const { getNoteStats } = await import("./aggregate");
    const result = await getNoteStats("user_123");

    expect(result).toEqual({
      count: 5,
      storageBytes: 12345,
      daily: [{ _id: "2026-03-10", count: 2 }],
      activeDays: ["2026-03-09", "2026-03-10"],
    });
    // Exactly one aggregate() call — no find(), no separate queries.
    expect(noteAggregateMock).toHaveBeenCalledTimes(1);
    const pipeline = noteAggregateMock.mock.calls[0][0];
    expect(pipeline[0]).toEqual({ $match: { userId: "user_123" } });
    expect(pipeline[1]).toHaveProperty("$facet");
  });

  it("defaults to zeros when the user has no notes (empty facets)", async () => {
    noteAggregateMock.mockResolvedValue([{ totals: [], daily: [], activeDays: [] }]);
    const { getNoteStats } = await import("./aggregate");
    const result = await getNoteStats("user_123");
    expect(result).toEqual({ count: 0, storageBytes: 0, daily: [], activeDays: [] });
  });
});

describe("getConversationStats", () => {
  beforeEach(() => vi.clearAllMocks());

  it("sums message counts and uses updatedAt for activeDays", async () => {
    conversationAggregateMock.mockResolvedValue([
      {
        totals: [{ _id: null, count: 3, messages: 20 }],
        daily: [{ _id: "2026-03-10", count: 1 }],
        activeDays: [{ _id: "2026-03-10" }],
      },
    ]);

    const { getConversationStats } = await import("./aggregate");
    const result = await getConversationStats("user_123");

    expect(result).toEqual({
      count: 3,
      messages: 20,
      daily: [{ _id: "2026-03-10", count: 1 }],
      activeDays: ["2026-03-10"],
    });

    const pipeline = conversationAggregateMock.mock.calls[0][0];
    const facet = pipeline[1].$facet;
    // activeDays facet must group by updatedAt, not createdAt.
    const activeDaysStage = facet.activeDays.find((s: Record<string, unknown>) => "$group" in s);
    expect(JSON.stringify(activeDaysStage)).toContain("updatedAt");
    // daily facet must group by createdAt.
    const dailyStage = facet.daily.find((s: Record<string, unknown>) => "$group" in s);
    expect(JSON.stringify(dailyStage)).toContain("createdAt");
  });
});

describe("getQuizStats", () => {
  beforeEach(() => vi.clearAllMocks());

  it("sums mcq and saq counts separately", async () => {
    quizAggregateMock.mockResolvedValue([
      {
        totals: [{ _id: null, count: 2, totalMcq: 15, totalSaq: 8 }],
        daily: [],
        activeDays: [],
      },
    ]);
    const { getQuizStats } = await import("./aggregate");
    const result = await getQuizStats("user_123");
    expect(result.count).toBe(2);
    expect(result.totalMcq).toBe(15);
    expect(result.totalSaq).toBe(8);
  });
});

describe("getSummaryStats", () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns count/daily/activeDays", async () => {
    summaryAggregateMock.mockResolvedValue([
      { totals: [{ _id: null, count: 4 }], daily: [{ _id: "2026-03-10", count: 1 }], activeDays: [{ _id: "2026-03-10" }] },
    ]);
    const { getSummaryStats } = await import("./aggregate");
    const result = await getSummaryStats("user_123");
    expect(result).toEqual({ count: 4, daily: [{ _id: "2026-03-10", count: 1 }], activeDays: ["2026-03-10"] });
  });
});

describe("getChunkStats", () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns the chunk count and distinct indexed-note count via aggregation, not find()", async () => {
    chunkCountMock.mockResolvedValue(500);
    chunkAggregateMock.mockResolvedValue([{ indexedNotes: 12 }]);

    const { getChunkStats } = await import("./aggregate");
    const result = await getChunkStats("user_123");

    expect(result).toEqual({ count: 500, indexedNotes: 12 });
    expect(chunkAggregateMock).toHaveBeenCalledTimes(1);
  });

  it("defaults indexedNotes to 0 when the user has no chunks", async () => {
    chunkCountMock.mockResolvedValue(0);
    chunkAggregateMock.mockResolvedValue([]);
    const { getChunkStats } = await import("./aggregate");
    const result = await getChunkStats("user_123");
    expect(result.indexedNotes).toBe(0);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test`
Expected: FAIL — `./aggregate` does not exist.

- [ ] **Step 3: Implement**

```typescript
// src/lib/analytics/aggregate.ts
import { Note } from "@/models/note.model";
import { Conversation } from "@/models/conversation.model";
import { Summary } from "@/models/summary.model";
import { Quiz } from "@/models/quiz.model";
import { Chunk } from "@/models/chunk.model";
import { startOfWindow } from "./streak";

const ACTIVITY_WINDOW_DAYS = 14;

type DailyBucket = { _id: string; count: number }[];

function dayGroup(field: string) {
  return { $dateToString: { format: "%Y-%m-%d", date: `$${field}`, timezone: "UTC" } };
}

export async function getNoteStats(userId: string) {
  const [result] = await Note.aggregate([
    { $match: { userId } },
    {
      $facet: {
        totals: [{ $group: { _id: null, count: { $sum: 1 }, storageBytes: { $sum: "$sizeBytes" } } }],
        daily: [
          { $match: { createdAt: { $gte: startOfWindow(ACTIVITY_WINDOW_DAYS) } } },
          { $group: { _id: dayGroup("createdAt"), count: { $sum: 1 } } },
        ],
        activeDays: [{ $group: { _id: dayGroup("createdAt") } }],
      },
    },
  ]);

  return {
    count: result.totals[0]?.count ?? 0,
    storageBytes: result.totals[0]?.storageBytes ?? 0,
    daily: result.daily as DailyBucket,
    activeDays: (result.activeDays as { _id: string }[]).map((d) => d._id),
  };
}

export async function getConversationStats(userId: string) {
  const [result] = await Conversation.aggregate([
    { $match: { userId } },
    {
      $facet: {
        totals: [
          { $project: { messageCount: { $size: { $ifNull: ["$messages", []] } } } },
          { $group: { _id: null, count: { $sum: 1 }, messages: { $sum: "$messageCount" } } },
        ],
        daily: [
          { $match: { createdAt: { $gte: startOfWindow(ACTIVITY_WINDOW_DAYS) } } },
          { $group: { _id: dayGroup("createdAt"), count: { $sum: 1 } } },
        ],
        // Streak counts a conversation as "active" on any day it was updated, not just created.
        activeDays: [{ $group: { _id: dayGroup("updatedAt") } }],
      },
    },
  ]);

  return {
    count: result.totals[0]?.count ?? 0,
    messages: result.totals[0]?.messages ?? 0,
    daily: result.daily as DailyBucket,
    activeDays: (result.activeDays as { _id: string }[]).map((d) => d._id),
  };
}

export async function getSummaryStats(userId: string) {
  const [result] = await Summary.aggregate([
    { $match: { userId } },
    {
      $facet: {
        totals: [{ $group: { _id: null, count: { $sum: 1 } } }],
        daily: [
          { $match: { createdAt: { $gte: startOfWindow(ACTIVITY_WINDOW_DAYS) } } },
          { $group: { _id: dayGroup("createdAt"), count: { $sum: 1 } } },
        ],
        activeDays: [{ $group: { _id: dayGroup("createdAt") } }],
      },
    },
  ]);

  return {
    count: result.totals[0]?.count ?? 0,
    daily: result.daily as DailyBucket,
    activeDays: (result.activeDays as { _id: string }[]).map((d) => d._id),
  };
}

export async function getQuizStats(userId: string) {
  const [result] = await Quiz.aggregate([
    { $match: { userId } },
    {
      $facet: {
        totals: [
          {
            $project: {
              mcqCount: { $size: { $ifNull: ["$mcqs", []] } },
              saqCount: { $size: { $ifNull: ["$saqs", []] } },
            },
          },
          { $group: { _id: null, count: { $sum: 1 }, totalMcq: { $sum: "$mcqCount" }, totalSaq: { $sum: "$saqCount" } } },
        ],
        daily: [
          { $match: { createdAt: { $gte: startOfWindow(ACTIVITY_WINDOW_DAYS) } } },
          { $group: { _id: dayGroup("createdAt"), count: { $sum: 1 } } },
        ],
        activeDays: [{ $group: { _id: dayGroup("createdAt") } }],
      },
    },
  ]);

  return {
    count: result.totals[0]?.count ?? 0,
    totalMcq: result.totals[0]?.totalMcq ?? 0,
    totalSaq: result.totals[0]?.totalSaq ?? 0,
    daily: result.daily as DailyBucket,
    activeDays: (result.activeDays as { _id: string }[]).map((d) => d._id),
  };
}

export async function getChunkStats(userId: string) {
  const [count, indexedResult] = await Promise.all([
    Chunk.countDocuments({ userId }),
    Chunk.aggregate([
      { $match: { userId } },
      { $group: { _id: "$noteId" } },
      { $count: "indexedNotes" },
    ]),
  ]);

  return {
    count,
    indexedNotes: indexedResult[0]?.indexedNotes ?? 0,
  };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test`
Expected: PASS — all tests pass.

- [ ] **Step 5: Run the full suite and build**

Run: `npm test && npm run build`
Expected: all tests pass, build succeeds.

- [ ] **Step 6: Commit**

```bash
git add src/lib/analytics/aggregate.ts src/lib/analytics/aggregate.test.ts
git commit -m "feat: add MongoDB aggregation-pipeline stats queries for analytics"
```

---

### Task 3: GET /api/analytics

**Files:**
- Create: `src/app/api/analytics/route.ts`
- Test: `src/app/api/analytics/route.test.ts`

**Interfaces:**
- Consumes: `auth()`, `connectDB()`, `getNoteStats`/`getConversationStats`/`getSummaryStats`/`getQuizStats`/`getChunkStats` (Task 2), `lastNDays`/`computeStreak` (Task 1).
- Produces: `GET /api/analytics`, used by Task 5's UI.

- [ ] **Step 1: Write the failing test**

```typescript
// src/app/api/analytics/route.test.ts
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@clerk/nextjs/server", () => ({ auth: vi.fn() }));
vi.mock("@/lib/db", () => ({ connectDB: vi.fn().mockResolvedValue(undefined) }));

vi.mock("@/lib/analytics/aggregate", () => ({
  getNoteStats: vi.fn(),
  getConversationStats: vi.fn(),
  getSummaryStats: vi.fn(),
  getQuizStats: vi.fn(),
  getChunkStats: vi.fn(),
}));

import { auth } from "@clerk/nextjs/server";
import {
  getNoteStats,
  getConversationStats,
  getSummaryStats,
  getQuizStats,
  getChunkStats,
} from "@/lib/analytics/aggregate";
import { GET } from "./route";

describe("GET /api/analytics", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(auth).mockResolvedValue({ userId: "user_123" } as never);
    vi.mocked(getNoteStats).mockResolvedValue({
      count: 5,
      storageBytes: 1000,
      daily: [{ _id: "2026-03-10", count: 2 }],
      activeDays: ["2026-03-09", "2026-03-10"],
    });
    vi.mocked(getConversationStats).mockResolvedValue({
      count: 3,
      messages: 20,
      daily: [{ _id: "2026-03-10", count: 1 }],
      activeDays: ["2026-03-10"],
    });
    vi.mocked(getSummaryStats).mockResolvedValue({ count: 2, daily: [], activeDays: ["2026-03-08"] });
    vi.mocked(getQuizStats).mockResolvedValue({
      count: 1,
      totalMcq: 10,
      totalSaq: 5,
      daily: [],
      activeDays: ["2026-03-07"],
    });
    vi.mocked(getChunkStats).mockResolvedValue({ count: 200, indexedNotes: 4 });
  });

  it("returns 401 when unauthenticated", async () => {
    vi.mocked(auth).mockResolvedValue({ userId: null } as never);
    const res = await GET();
    expect(res.status).toBe(401);
  });

  it("assembles totals, activity, streak, and feature usage from the aggregated stats", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    const body = await res.json();

    expect(body.totals).toEqual({
      notes: 5,
      conversations: 3,
      messages: 20,
      summaries: 2,
      quizzes: 1,
      questions: 15,
      chunks: 200,
      storageBytes: 1000,
    });
    expect(body.activity).toHaveLength(14);
    expect(body.activity[body.activity.length - 1]).toEqual({
      date: "2026-03-10",
      notes: 2,
      conversations: 1,
      summaries: 0,
      quizzes: 0,
    });
    expect(body.streak.activeDays).toBeGreaterThan(0);
    expect(body.featureUsage).toEqual([
      { key: "notes", label: "Notes", value: 5 },
      { key: "chat", label: "AI chats", value: 3 },
      { key: "summaries", label: "Summaries", value: 2 },
      { key: "quizzes", label: "Quizzes", value: 1 },
    ]);
    expect(body.knowledge).toEqual({ chunks: 200, indexedNotes: 4 });
  });

  it("calls every aggregate function with the authenticated userId, scoping all stats", async () => {
    await GET();
    expect(getNoteStats).toHaveBeenCalledWith("user_123");
    expect(getConversationStats).toHaveBeenCalledWith("user_123");
    expect(getSummaryStats).toHaveBeenCalledWith("user_123");
    expect(getQuizStats).toHaveBeenCalledWith("user_123");
    expect(getChunkStats).toHaveBeenCalledWith("user_123");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test`
Expected: FAIL — `./route` does not exist.

- [ ] **Step 3: Implement**

```typescript
// src/app/api/analytics/route.ts
import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { connectDB } from "@/lib/db";
import {
  getNoteStats,
  getConversationStats,
  getSummaryStats,
  getQuizStats,
  getChunkStats,
} from "@/lib/analytics/aggregate";
import { lastNDays, computeStreak } from "@/lib/analytics/streak";

const DAYS = 14;

export async function GET() {
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
  }

  await connectDB();

  const [notes, conversations, summaries, quizzes, chunks] = await Promise.all([
    getNoteStats(userId),
    getConversationStats(userId),
    getSummaryStats(userId),
    getQuizStats(userId),
    getChunkStats(userId),
  ]);

  const keys = lastNDays(DAYS);
  const bucketFor = (daily: { _id: string; count: number }[]) => {
    const map = new Map(daily.map((d) => [d._id, d.count]));
    return (k: string) => map.get(k) ?? 0;
  };
  const notesFor = bucketFor(notes.daily);
  const conversationsFor = bucketFor(conversations.daily);
  const summariesFor = bucketFor(summaries.daily);
  const quizzesFor = bucketFor(quizzes.daily);

  const activity = keys.map((date) => ({
    date,
    notes: notesFor(date),
    conversations: conversationsFor(date),
    summaries: summariesFor(date),
    quizzes: quizzesFor(date),
  }));

  const allActiveDays = [
    ...notes.activeDays,
    ...conversations.activeDays,
    ...summaries.activeDays,
    ...quizzes.activeDays,
  ];
  const streak = computeStreak(allActiveDays);

  return NextResponse.json({
    totals: {
      notes: notes.count,
      conversations: conversations.count,
      messages: conversations.messages,
      summaries: summaries.count,
      quizzes: quizzes.count,
      questions: quizzes.totalMcq + quizzes.totalSaq,
      chunks: chunks.count,
      storageBytes: notes.storageBytes,
    },
    activity,
    quiz: {
      quizzes: quizzes.count,
      totalMcq: quizzes.totalMcq,
      totalSaq: quizzes.totalSaq,
      avgPerQuiz: quizzes.count ? Math.round((quizzes.totalMcq + quizzes.totalSaq) / quizzes.count) : 0,
    },
    featureUsage: [
      { key: "notes", label: "Notes", value: notes.count },
      { key: "chat", label: "AI chats", value: conversations.count },
      { key: "summaries", label: "Summaries", value: summaries.count },
      { key: "quizzes", label: "Quizzes", value: quizzes.count },
    ],
    knowledge: { chunks: chunks.count, indexedNotes: chunks.indexedNotes },
    streak,
  });
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test`
Expected: PASS — all 3 test cases pass.

- [ ] **Step 5: Run the full suite and build**

Run: `npm test && npm run build`
Expected: all tests pass, build succeeds.

- [ ] **Step 6: Commit**

```bash
git add src/app/api/analytics/route.ts src/app/api/analytics/route.test.ts
git commit -m "feat: add GET /api/analytics assembling aggregated stats, activity, and streak"
```

---

### Task 4: GET /api/analytics/insights (AI study coach)

**Files:**
- Modify: `src/lib/rate-limit.ts`
- Modify: `src/lib/rate-limit.test.ts`
- Create: `src/app/api/analytics/insights/route.ts`
- Test: `src/app/api/analytics/insights/route.test.ts`

**Interfaces:**
- Consumes: `auth()`, `connectDB()`, `chatComplete` (Phase 4), `getNoteStats`/`getConversationStats`/`getSummaryStats`/`getQuizStats` (Task 2), `computeStreak` (Task 1), `insightsRatelimit` (new).
- Produces: `GET /api/analytics/insights`, used by Task 5's UI.

- [ ] **Step 1: Write the failing test for `insightsRatelimit`**

Add to `src/lib/rate-limit.test.ts`, mirroring the existing `quizzesRatelimit` test.

- [ ] **Step 2: Run test to verify it fails, then add `insightsRatelimit`**

```typescript
// src/lib/rate-limit.ts — add alongside the others
// 20 insights requests per 15 minutes per user — one AI call per request, generous
// since it's a lightweight, infrequently-refreshed summary blurb.
export const insightsRatelimit = createLazyRatelimit("ratelimit:insights", 20, "15 m");
```

Run: `npm test` — confirm PASS.

- [ ] **Step 3: Write the failing test for the insights route**

```typescript
// src/app/api/analytics/insights/route.test.ts
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@clerk/nextjs/server", () => ({ auth: vi.fn() }));
vi.mock("@/lib/db", () => ({ connectDB: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/lib/rate-limit", () => ({
  insightsRatelimit: { limit: vi.fn().mockResolvedValue({ success: true }) },
}));
vi.mock("@/lib/ai-providers", () => ({ chatComplete: vi.fn() }));
vi.mock("@/lib/analytics/aggregate", () => ({
  getNoteStats: vi.fn(),
  getConversationStats: vi.fn(),
  getSummaryStats: vi.fn(),
  getQuizStats: vi.fn(),
}));

import { auth } from "@clerk/nextjs/server";
import { chatComplete } from "@/lib/ai-providers";
import {
  getNoteStats,
  getConversationStats,
  getSummaryStats,
  getQuizStats,
} from "@/lib/analytics/aggregate";
import { GET } from "./route";

const EMPTY_STATS = { count: 0, daily: [], activeDays: [] };

describe("GET /api/analytics/insights", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(auth).mockResolvedValue({ userId: "user_123" } as never);
  });

  it("returns 401 when unauthenticated", async () => {
    vi.mocked(auth).mockResolvedValue({ userId: null } as never);
    const res = await GET();
    expect(res.status).toBe(401);
  });

  it("returns a canned encouragement message when the user has no activity at all", async () => {
    vi.mocked(getNoteStats).mockResolvedValue({ ...EMPTY_STATS, storageBytes: 0 });
    vi.mocked(getConversationStats).mockResolvedValue({ ...EMPTY_STATS, messages: 0 });
    vi.mocked(getSummaryStats).mockResolvedValue(EMPTY_STATS);
    vi.mocked(getQuizStats).mockResolvedValue({ ...EMPTY_STATS, totalMcq: 0, totalSaq: 0 });

    const res = await GET();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.insights).toMatch(/just getting started/i);
    expect(chatComplete).not.toHaveBeenCalled();
  });

  it("calls chatComplete with a stats summary when the user has activity", async () => {
    vi.mocked(getNoteStats).mockResolvedValue({ count: 5, storageBytes: 1000, daily: [], activeDays: [] });
    vi.mocked(getConversationStats).mockResolvedValue({ count: 2, messages: 10, daily: [], activeDays: [] });
    vi.mocked(getSummaryStats).mockResolvedValue({ count: 1, daily: [], activeDays: [] });
    vi.mocked(getQuizStats).mockResolvedValue({
      count: 1,
      totalMcq: 10,
      totalSaq: 5,
      daily: [],
      activeDays: ["2026-03-10"],
    });
    vi.mocked(chatComplete).mockResolvedValue("Great work this week! - Keep it up.");

    const res = await GET();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.insights).toBe("Great work this week! - Keep it up.");
    expect(chatComplete).toHaveBeenCalledTimes(1);
    const [, messages, options] = vi.mocked(chatComplete).mock.calls[0];
    expect(messages[0].content).toContain("Notes uploaded: 5");
    expect(options?.system).toMatch(/study coach/i);
  });

  it("returns 429 when rate limited", async () => {
    const { insightsRatelimit } = await import("@/lib/rate-limit");
    vi.mocked(insightsRatelimit.limit).mockResolvedValueOnce({ success: false } as never);
    const res = await GET();
    expect(res.status).toBe(429);
  });

  it("returns 502 when the AI call fails", async () => {
    vi.mocked(getNoteStats).mockResolvedValue({ count: 5, storageBytes: 0, daily: [], activeDays: [] });
    vi.mocked(getConversationStats).mockResolvedValue({ count: 0, messages: 0, daily: [], activeDays: [] });
    vi.mocked(getSummaryStats).mockResolvedValue(EMPTY_STATS);
    vi.mocked(getQuizStats).mockResolvedValue({ ...EMPTY_STATS, totalMcq: 0, totalSaq: 0 });
    vi.mocked(chatComplete).mockRejectedValue(new Error("AI unavailable"));

    const res = await GET();
    expect(res.status).toBe(502);
  });
});
```

- [ ] **Step 4: Run test to verify it fails**

Run: `npm test`
Expected: FAIL — `./route` does not exist.

- [ ] **Step 5: Implement**

```typescript
// src/app/api/analytics/insights/route.ts
import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { connectDB } from "@/lib/db";
import { chatComplete } from "@/lib/ai-providers";
import { insightsRatelimit } from "@/lib/rate-limit";
import { getNoteStats, getConversationStats, getSummaryStats, getQuizStats } from "@/lib/analytics/aggregate";
import { computeStreak } from "@/lib/analytics/streak";

const INSIGHTS_MODEL = "llama-3.1-8b-instant";

const SYSTEM =
  "You are an encouraging study coach. Given a student's usage stats on the Studify app, " +
  "write a short, motivating analysis. Use Markdown: one upbeat opening sentence, then a " +
  "bullet list of 2-3 specific, actionable suggestions based on the numbers. Keep it under " +
  "120 words. Do not invent data beyond what's given.";

export async function GET() {
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
  }

  const { success } = await insightsRatelimit.limit(userId);
  if (!success) {
    return NextResponse.json(
      { message: "Too many insight requests. Please wait a few minutes and try again." },
      { status: 429 }
    );
  }

  await connectDB();

  const [notes, conversations, summaries, quizzes] = await Promise.all([
    getNoteStats(userId),
    getConversationStats(userId),
    getSummaryStats(userId),
    getQuizStats(userId),
  ]);

  if (notes.count + conversations.count + summaries.count + quizzes.count === 0) {
    return NextResponse.json({
      insights:
        "You're just getting started! Upload your first set of notes, then try the AI chat and a quiz to see your progress grow here.",
    });
  }

  const streak = computeStreak(quizzes.activeDays);
  const stats =
    `Notes uploaded: ${notes.count}\n` +
    `AI conversations: ${conversations.count}\n` +
    `Summaries generated: ${summaries.count}\n` +
    `Quizzes created: ${quizzes.count} (with ${quizzes.totalMcq + quizzes.totalSaq} questions total)\n` +
    `Longest quiz streak: ${streak.longest} day(s)`;

  let insights: string;
  try {
    insights = await chatComplete(
      INSIGHTS_MODEL,
      [{ role: "user", content: `Here are my Studify stats:\n${stats}\n\nGive me my study insights.` }],
      { system: SYSTEM, temperature: 0.7, maxTokens: 350 }
    );
  } catch (err) {
    return NextResponse.json({ message: (err as Error).message || "Could not generate insights." }, { status: 502 });
  }

  return NextResponse.json({ insights });
}
```

- [ ] **Step 6: Run test to verify it passes**

Run: `npm test`
Expected: PASS — all 5 test cases pass.

- [ ] **Step 7: Run the full suite and build**

Run: `npm test && npm run build`
Expected: all tests pass, build succeeds.

- [ ] **Step 8: Commit**

```bash
git add src/lib/rate-limit.ts src/lib/rate-limit.test.ts \
  src/app/api/analytics/insights
git commit -m "feat: add AI study-coach insights endpoint"
```

---

### Task 5: Analytics UI

**Files:**
- Modify: `package.json`
- Create: `src/components/analytics/stat-tile.tsx`
- Create: `src/components/analytics/activity-chart.tsx`
- Create: `src/app/(dashboard)/analytics/page.tsx`
- Test: `src/components/analytics/stat-tile.test.tsx`

**Interfaces:**
- Consumes: `GET /api/analytics`, `GET /api/analytics/insights` (Tasks 3-4), shadcn `Card` (Phase 1), `recharts`.
- Produces: the real `/analytics` page — the last piece of Phase 6.

- [ ] **Step 1: Install recharts**

```bash
npm install recharts
```

- [ ] **Step 2: Write the failing test**

```typescript
// src/components/analytics/stat-tile.test.tsx
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { StatTile } from "./stat-tile";

describe("StatTile", () => {
  it("renders a label and value", () => {
    render(<StatTile label="Notes" value={12} />);
    expect(screen.getByText("Notes")).toBeInTheDocument();
    expect(screen.getByText("12")).toBeInTheDocument();
  });

  it("formats a byte-size value as a human-readable string when unit='bytes'", () => {
    render(<StatTile label="Storage" value={1_572_864} unit="bytes" />);
    expect(screen.getByText("1.5 MB")).toBeInTheDocument();
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npm test`
Expected: FAIL — `./stat-tile` does not exist.

- [ ] **Step 4: Implement `StatTile`**

```typescript
// src/components/analytics/stat-tile.tsx
import { Card } from "@/components/ui/card";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex++;
  }
  return `${value.toFixed(1)} ${units[unitIndex]}`;
}

export function StatTile({
  label,
  value,
  unit,
}: {
  label: string;
  value: number;
  unit?: "bytes";
}) {
  const display = unit === "bytes" ? formatBytes(value) : String(value);
  return (
    <Card className="flex flex-col gap-1 p-4">
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className="text-2xl font-semibold">{display}</p>
    </Card>
  );
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `npm test`
Expected: PASS.

- [ ] **Step 6: Implement `ActivityChart` (no dedicated test — thin recharts wrapper over already-correct API data)**

```typescript
// src/components/analytics/activity-chart.tsx
"use client";

import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

type ActivityPoint = { date: string; notes: number; conversations: number; summaries: number; quizzes: number };

export function ActivityChart({ data }: { data: ActivityPoint[] }) {
  return (
    <div className="h-64 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data}>
          <CartesianGrid strokeDasharray="3 3" className="stroke-border" />
          <XAxis dataKey="date" tick={{ fontSize: 11 }} tickFormatter={(d: string) => d.slice(5)} />
          <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
          <Tooltip />
          <Legend />
          <Bar dataKey="notes" stackId="a" fill="var(--color-accent-from)" name="Notes" />
          <Bar dataKey="conversations" stackId="a" fill="var(--color-accent-to)" name="Chats" />
          <Bar dataKey="summaries" stackId="a" fill="#22c55e" name="Summaries" />
          <Bar dataKey="quizzes" stackId="a" fill="#eab308" name="Quizzes" />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
```

- [ ] **Step 7: Implement the analytics page**

```typescript
// src/app/(dashboard)/analytics/page.tsx
"use client";

import { useEffect, useState } from "react";
import { StatTile } from "@/components/analytics/stat-tile";
import { ActivityChart } from "@/components/analytics/activity-chart";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

type Analytics = {
  totals: {
    notes: number;
    conversations: number;
    messages: number;
    summaries: number;
    quizzes: number;
    questions: number;
    chunks: number;
    storageBytes: number;
  };
  activity: { date: string; notes: number; conversations: number; summaries: number; quizzes: number }[];
  streak: { current: number; longest: number; activeDays: number };
};

export default function AnalyticsPage() {
  const [data, setData] = useState<Analytics | null>(null);
  const [insights, setInsights] = useState<string | null>(null);
  const [loadingInsights, setLoadingInsights] = useState(false);

  useEffect(() => {
    fetch("/api/analytics")
      .then((res) => res.json())
      .then(setData);
  }, []);

  async function loadInsights() {
    setLoadingInsights(true);
    try {
      const res = await fetch("/api/analytics/insights");
      const body = await res.json();
      setInsights(res.ok ? body.insights : (body.message ?? "Could not load insights."));
    } finally {
      setLoadingInsights(false);
    }
  }

  if (!data) return <p className="text-sm text-muted-foreground">Loading…</p>;

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-semibold">Analytics</h1>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatTile label="Notes" value={data.totals.notes} />
        <StatTile label="AI chats" value={data.totals.conversations} />
        <StatTile label="Summaries" value={data.totals.summaries} />
        <StatTile label="Quizzes" value={data.totals.quizzes} />
        <StatTile label="Questions" value={data.totals.questions} />
        <StatTile label="Storage used" value={data.totals.storageBytes} unit="bytes" />
        <StatTile label="Current streak" value={data.streak.current} />
        <StatTile label="Longest streak" value={data.streak.longest} />
      </div>

      <Card className="p-4">
        <h2 className="mb-2 text-sm font-medium text-muted-foreground">Last 14 days</h2>
        <ActivityChart data={data.activity} />
      </Card>

      <Card className="flex flex-col gap-2 p-4">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-medium text-muted-foreground">Study coach</h2>
          <Button size="sm" variant="outline" onClick={loadInsights} disabled={loadingInsights}>
            {loadingInsights ? "Thinking…" : insights ? "Refresh" : "Get insights"}
          </Button>
        </div>
        {insights && <p className="whitespace-pre-wrap text-sm">{insights}</p>}
      </Card>
    </div>
  );
}
```

- [ ] **Step 8: Manual verification**

Run: `npm run dev`. Same accepted limitation as every prior external-service-dependent task: real end-to-end verification requires real Clerk/MongoDB/Groq credentials. Confirm what's checkable without them: the `/analytics` page compiles and renders behind the dashboard auth gate, `npm run build` succeeds.

- [ ] **Step 9: Run the full suite and build**

Run: `npm test && npm run build`
Expected: all tests pass, build succeeds.

- [ ] **Step 10: Commit**

```bash
git add package.json package-lock.json src/components/analytics src/app/\(dashboard\)/analytics
git commit -m "feat: add analytics UI with stat tiles, activity chart, and AI study coach"
```

---

## Definition of done for this phase

- `GET /api/analytics` returns totals, a 14-day activity breakdown, a study streak, feature-usage counts, and knowledge-base stats — computed entirely via MongoDB aggregation pipelines, with no `.find()` + JS-side reduction over a full collection anywhere in this phase.
- `GET /api/analytics/insights` returns an AI-generated study-coach blurb, rate-limited per user, with a canned message for brand-new accounts (no AI call wasted on an empty-stats user) and a 502 on AI failure.
- `Conversation` activity correctly distinguishes `createdAt` (daily chart) from `updatedAt` (streak "active day" set).
- `/analytics` renders inside the Phase 1 dashboard shell: stat tiles, a stacked activity bar chart, streak display, and an on-demand AI insights panel.
- `npm test` and `npm run build` both pass with zero failures.
- Every task above is committed separately.
- **Deferred, not blocking:** full browser-driven end-to-end verification (real Clerk/MongoDB/Groq credentials aren't fully set up in this environment) — same accepted limitation as every external-service-dependent task in Phases 1-5.

**Next phase:** Phase 7 (Landing/marketing polish) — the Bold & Premium 3D scrollytelling landing page discussed earlier in this project, plus a final UI pass across the app.
