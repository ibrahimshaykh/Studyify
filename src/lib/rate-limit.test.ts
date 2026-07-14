import { describe, it, expect, vi } from "vitest";

vi.mock("@upstash/redis", () => ({
  Redis: { fromEnv: vi.fn(() => ({})) },
}));

const limitMock = vi.fn().mockResolvedValue({ success: true });
vi.mock("@upstash/ratelimit", () => ({
  Ratelimit: Object.assign(
    vi.fn(function () {
      return { limit: limitMock };
    }),
    { slidingWindow: vi.fn((count: number, window: string) => ({ count, window })) }
  ),
}));

describe("notesRatelimit", () => {
  it("calls limit with the given key and returns the result", async () => {
    const { notesRatelimit } = await import("./rate-limit");
    const result = await notesRatelimit.limit("user_123");
    expect(limitMock).toHaveBeenCalledWith("user_123");
    expect(result).toEqual({ success: true });
  });
});
