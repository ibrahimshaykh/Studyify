// src/lib/analytics/aggregate.test.ts
import { describe, it, expect, vi, beforeEach } from "vitest";

const noteAggregateMock = vi.fn();
vi.mock("@/models/note.model", () => ({ Note: { aggregate: (...args: unknown[]) => noteAggregateMock(...args) } }));

const conversationAggregateMock = vi.fn();
vi.mock("@/models/conversation.model", () => ({
  Conversation: { aggregate: (...args: unknown[]) => conversationAggregateMock(...args) },
}));

const chatMessageCountMock = vi.fn();
vi.mock("@/models/chat-message.model", () => ({
  ChatMessage: { countDocuments: (...args: unknown[]) => chatMessageCountMock(...args) },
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

  it("counts messages from ChatMessage by userId and uses updatedAt for activeDays", async () => {
    chatMessageCountMock.mockResolvedValue(20);
    conversationAggregateMock.mockResolvedValue([
      {
        totals: [{ _id: null, count: 3 }],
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

    expect(chatMessageCountMock).toHaveBeenCalledWith({ userId: "user_123" });

    const pipeline = conversationAggregateMock.mock.calls[0][0];
    expect(pipeline[0]).toEqual({ $match: { userId: "user_123" } });
    const facet = pipeline[1].$facet;
    // Message counts no longer come from the legacy embedded Conversation.messages array.
    expect(JSON.stringify(facet.totals)).not.toContain("$messages");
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

    const pipeline = quizAggregateMock.mock.calls[0][0];
    const totalsFacet = pipeline[1].$facet.totals;
    expect(JSON.stringify(totalsFacet)).toContain("mcqs");
    expect(JSON.stringify(totalsFacet)).toContain("saqs");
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

    const pipeline = summaryAggregateMock.mock.calls[0][0];
    const facet = pipeline[1].$facet;
    // Both daily and activeDays facets group by createdAt for summaries.
    const dailyStage = facet.daily.find((s: Record<string, unknown>) => "$group" in s);
    expect(JSON.stringify(dailyStage)).toContain("createdAt");
    const activeDaysStage = facet.activeDays.find((s: Record<string, unknown>) => "$group" in s);
    expect(JSON.stringify(activeDaysStage)).toContain("createdAt");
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

    const pipeline = chunkAggregateMock.mock.calls[0][0];
    expect(JSON.stringify(pipeline)).toContain("noteId");
  });

  it("defaults indexedNotes to 0 when the user has no chunks", async () => {
    chunkCountMock.mockResolvedValue(0);
    chunkAggregateMock.mockResolvedValue([]);
    const { getChunkStats } = await import("./aggregate");
    const result = await getChunkStats("user_123");
    expect(result.indexedNotes).toBe(0);
  });
});

describe("getQuizPerformance", () => {
  beforeEach(() => vi.clearAllMocks());

  it("computes average and best score percentage across all attempts", async () => {
    quizAggregateMock.mockResolvedValue([
      { _id: null, attemptsCount: 3, averageScorePct: 66.66666, bestScorePct: 90 },
    ]);
    const { getQuizPerformance } = await import("./aggregate");
    const result = await getQuizPerformance("user_123");
    expect(result).toEqual({ attemptsCount: 3, averageScorePct: 67, bestScorePct: 90 });

    const pipeline = quizAggregateMock.mock.calls[0][0];
    expect(pipeline[0]).toEqual({ $match: { userId: "user_123" } });
    expect(JSON.stringify(pipeline)).toContain("attempts");
  });

  it("defaults to zeros when the user has no quiz attempts", async () => {
    quizAggregateMock.mockResolvedValue([]);
    const { getQuizPerformance } = await import("./aggregate");
    const result = await getQuizPerformance("user_123");
    expect(result).toEqual({ attemptsCount: 0, averageScorePct: 0, bestScorePct: 0 });
  });
});
