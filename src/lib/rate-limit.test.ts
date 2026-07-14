import { describe, it, expect, vi } from "vitest";

vi.mock("@upstash/redis", () => ({
  Redis: { fromEnv: vi.fn(() => ({})) },
}));

const limitMock = vi.fn().mockResolvedValue({ success: true });
const RatelimitConstructorMock = vi.fn(function (this: unknown) {
  return { limit: limitMock };
});
vi.mock("@upstash/ratelimit", () => ({
  Ratelimit: Object.assign(RatelimitConstructorMock, {
    slidingWindow: vi.fn((count: number, window: string) => ({ count, window })),
  }),
}));

describe("notesRatelimit", () => {
  it("does not construct the Ratelimit client until first use", async () => {
    await import("./rate-limit");
    expect(RatelimitConstructorMock).not.toHaveBeenCalled();
  });

  it("constructs lazily on first .limit() call and returns the result", async () => {
    vi.resetModules();
    const { notesRatelimit } = await import("./rate-limit");
    const result = await notesRatelimit.limit("user_123");
    expect(RatelimitConstructorMock).toHaveBeenCalledTimes(1);
    expect(limitMock).toHaveBeenCalledWith("user_123");
    expect(result).toEqual({ success: true });
  });
});
