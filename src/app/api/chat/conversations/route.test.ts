import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@clerk/nextjs/server", () => ({ auth: vi.fn() }));
vi.mock("@/lib/db", () => ({ connectDB: vi.fn().mockResolvedValue(undefined) }));

const findMock = vi.fn();
vi.mock("@/models/conversation.model", () => ({
  Conversation: { find: (...args: unknown[]) => findMock(...args) },
}));

import { auth } from "@clerk/nextjs/server";
import { GET } from "./route";

describe("GET /api/chat/conversations", () => {
  beforeEach(() => {
    vi.mocked(auth).mockResolvedValue({ userId: "user_123" } as never);
  });

  it("returns 401 when unauthenticated", async () => {
    vi.mocked(auth).mockResolvedValue({ userId: null } as never);
    const res = await GET();
    expect(res.status).toBe(401);
  });

  it("returns the caller's conversations, lightweight (no message bodies), newest first", async () => {
    const selectMock = vi.fn().mockReturnThis();
    const sortMock = vi.fn().mockResolvedValue([{ _id: "1", title: "Chat 1" }]);
    findMock.mockReturnValue({ select: selectMock, sort: sortMock });

    const res = await GET();
    expect(res.status).toBe(200);
    expect(findMock).toHaveBeenCalledWith({ userId: "user_123" });
    expect(selectMock).toHaveBeenCalledWith("title lastModel updatedAt");
    expect(sortMock).toHaveBeenCalledWith({ updatedAt: -1 });
  });
});
