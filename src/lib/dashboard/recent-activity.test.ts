import { describe, it, expect, vi, beforeEach } from "vitest";

const noteFindOneMock = vi.fn();
const noteFindByIdMock = vi.fn();
vi.mock("@/models/note.model", () => ({
  Note: {
    findOne: (...args: unknown[]) => noteFindOneMock(...args),
    findById: (...args: unknown[]) => noteFindByIdMock(...args),
  },
}));

const conversationFindOneMock = vi.fn();
vi.mock("@/models/conversation.model", () => ({
  Conversation: { findOne: (...args: unknown[]) => conversationFindOneMock(...args) },
}));

const summaryFindOneMock = vi.fn();
vi.mock("@/models/summary.model", () => ({
  Summary: { findOne: (...args: unknown[]) => summaryFindOneMock(...args) },
}));

const quizFindOneMock = vi.fn();
vi.mock("@/models/quiz.model", () => ({
  Quiz: { findOne: (...args: unknown[]) => quizFindOneMock(...args) },
}));

import { getMostRecentActivity } from "./recent-activity";

describe("getMostRecentActivity", () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns null when the user has no data at all", async () => {
    noteFindOneMock.mockResolvedValue(null);
    conversationFindOneMock.mockResolvedValue(null);
    summaryFindOneMock.mockResolvedValue(null);
    quizFindOneMock.mockResolvedValue(null);

    const result = await getMostRecentActivity("user_123");
    expect(result).toBeNull();
  });

  it("picks the single most recently updated item across all four kinds", async () => {
    noteFindOneMock.mockResolvedValue({ title: "Week 1", updatedAt: new Date("2026-03-01") });
    conversationFindOneMock.mockResolvedValue({ title: "Chat about X", updatedAt: new Date("2026-03-10") });
    summaryFindOneMock.mockResolvedValue({ noteId: "note_1", updatedAt: new Date("2026-03-05") });
    quizFindOneMock.mockResolvedValue({ noteId: "note_2", updatedAt: new Date("2026-03-02") });

    const result = await getMostRecentActivity("user_123");

    expect(result).toEqual({ kind: "chat", title: "Chat about X", href: "/chat" });
  });

  it("looks up the note title for summary/quiz kinds, since those don't carry their own title", async () => {
    noteFindOneMock.mockResolvedValue(null);
    conversationFindOneMock.mockResolvedValue(null);
    summaryFindOneMock.mockResolvedValue(null);
    quizFindOneMock.mockResolvedValue({ noteId: "note_2", updatedAt: new Date("2026-03-02") });
    noteFindByIdMock.mockResolvedValue({ title: "Week 2" });

    const result = await getMostRecentActivity("user_123");

    expect(result).toEqual({ kind: "quiz", title: "Week 2", href: "/quizzes" });
    expect(noteFindByIdMock).toHaveBeenCalledWith("note_2", "title");
  });

  it("scopes every query to the given userId", async () => {
    noteFindOneMock.mockResolvedValue(null);
    conversationFindOneMock.mockResolvedValue(null);
    summaryFindOneMock.mockResolvedValue(null);
    quizFindOneMock.mockResolvedValue(null);

    await getMostRecentActivity("user_123");

    expect(noteFindOneMock).toHaveBeenCalledWith({ userId: "user_123" }, expect.any(String), expect.any(Object));
    expect(conversationFindOneMock).toHaveBeenCalledWith({ userId: "user_123" }, expect.any(String), expect.any(Object));
    expect(summaryFindOneMock).toHaveBeenCalledWith({ userId: "user_123" }, expect.any(String), expect.any(Object));
    expect(quizFindOneMock).toHaveBeenCalledWith({ userId: "user_123" }, expect.any(String), expect.any(Object));
  });
});
