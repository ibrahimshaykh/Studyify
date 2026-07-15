import { describe, it, expect, vi } from "vitest";

vi.mock("@clerk/nextjs/server", () => ({ auth: vi.fn() }));
vi.mock("@/lib/db", () => ({ connectDB: vi.fn().mockResolvedValue(undefined) }));

const findMock = vi.fn();
vi.mock("@/models/quiz.model", () => ({ Quiz: { find: (...args: unknown[]) => findMock(...args) } }));

import { auth } from "@clerk/nextjs/server";
import { GET } from "./route";

describe("GET /api/quizzes", () => {
  it("returns 401 when unauthenticated", async () => {
    vi.mocked(auth).mockResolvedValue({ userId: null } as never);
    const res = await GET();
    expect(res.status).toBe(401);
  });

  it("returns the caller's quizzes, newest first", async () => {
    vi.mocked(auth).mockResolvedValue({ userId: "user_123" } as never);
    const sortMock = vi.fn().mockResolvedValue([{ _id: "1" }]);
    findMock.mockReturnValue({ sort: sortMock });

    const res = await GET();
    expect(res.status).toBe(200);
    expect(findMock).toHaveBeenCalledWith({ userId: "user_123" });
    expect(sortMock).toHaveBeenCalledWith({ updatedAt: -1 });
  });
});
