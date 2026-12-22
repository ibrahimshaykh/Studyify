import { describe, it, expect, vi } from "vitest";

vi.mock("@upstash/redis", () => ({
  Redis: { fromEnv: vi.fn(() => ({})) },
}));

const limitMock = vi.fn().mockResolvedValue({ success: true });
const getRemainingMock = vi.fn().mockResolvedValue({ remaining: 3, reset: 1_800_000_000_000, limit: 20 });
const RatelimitConstructorMock = vi.fn(function (this: unknown) {
  return { limit: limitMock, getRemaining: getRemainingMock };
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

describe("getRemaining (check without consuming)", () => {
  it("delegates to the lazily built limiter and never calls limit()", async () => {
    vi.clearAllMocks();
    vi.resetModules();
    const { notesRatelimit } = await import("./rate-limit");
    await expect(notesRatelimit.getRemaining("user_123")).resolves.toEqual({ remaining: 3, reset: 1_800_000_000_000, limit: 20 });
    expect(getRemainingMock).toHaveBeenCalledWith("user_123");
    expect(limitMock).not.toHaveBeenCalled();
  });
});

describe("chatRatelimit", () => {
  it("does not construct the Ratelimit client until first use", async () => {
    vi.clearAllMocks();
    vi.resetModules();
    await import("./rate-limit");
    expect(RatelimitConstructorMock).not.toHaveBeenCalled();
  });

  it("constructs lazily on first .limit() call and returns the result", async () => {
    vi.clearAllMocks();
    vi.resetModules();
    const { chatRatelimit } = await import("./rate-limit");
    const result = await chatRatelimit.limit("user_456");
    expect(RatelimitConstructorMock).toHaveBeenCalledTimes(1);
    expect(limitMock).toHaveBeenCalledWith("user_456");
    expect(result).toEqual({ success: true });
  });

  it("chatRatelimit and notesRatelimit are independent instances with separate state", async () => {
    vi.clearAllMocks();
    vi.resetModules();
    const { notesRatelimit, chatRatelimit } = await import("./rate-limit");

    // Call notesRatelimit
    await notesRatelimit.limit("user_123");
    expect(RatelimitConstructorMock).toHaveBeenCalledTimes(1);
    const firstCallArgs = RatelimitConstructorMock.mock.calls[0][0];

    // Reset for chatRatelimit call
    RatelimitConstructorMock.mockClear();

    // Call chatRatelimit
    await chatRatelimit.limit("user_456");
    expect(RatelimitConstructorMock).toHaveBeenCalledTimes(1);
    const secondCallArgs = RatelimitConstructorMock.mock.calls[0][0];

    // Verify they have different prefixes (proving they're independent instances)
    expect(firstCallArgs.prefix).toBe("ratelimit:notes");
    expect(secondCallArgs.prefix).toBe("ratelimit:chat");
  });
});

describe("summariesRatelimit", () => {
  it("does not construct the Ratelimit client until first use", async () => {
    vi.clearAllMocks();
    vi.resetModules();
    await import("./rate-limit");
    expect(RatelimitConstructorMock).not.toHaveBeenCalled();
  });

  it("constructs lazily on first .limit() call and returns the result", async () => {
    vi.clearAllMocks();
    vi.resetModules();
    const { summariesRatelimit } = await import("./rate-limit");
    const result = await summariesRatelimit.limit("user_789");
    expect(RatelimitConstructorMock).toHaveBeenCalledTimes(1);
    expect(limitMock).toHaveBeenCalledWith("user_789");
    expect(result).toEqual({ success: true });
  });

  it("summariesRatelimit and chatRatelimit are independent instances with separate state", async () => {
    vi.clearAllMocks();
    vi.resetModules();
    const { chatRatelimit, summariesRatelimit } = await import("./rate-limit");

    await chatRatelimit.limit("user_456");
    expect(RatelimitConstructorMock).toHaveBeenCalledTimes(1);
    const firstCallArgs = RatelimitConstructorMock.mock.calls[0][0];

    RatelimitConstructorMock.mockClear();

    await summariesRatelimit.limit("user_789");
    expect(RatelimitConstructorMock).toHaveBeenCalledTimes(1);
    const secondCallArgs = RatelimitConstructorMock.mock.calls[0][0];

    expect(firstCallArgs.prefix).toBe("ratelimit:chat");
    expect(secondCallArgs.prefix).toBe("ratelimit:summaries");
  });
});

describe("quizzesRatelimit", () => {
  it("does not construct the Ratelimit client until first use", async () => {
    vi.clearAllMocks();
    vi.resetModules();
    await import("./rate-limit");
    expect(RatelimitConstructorMock).not.toHaveBeenCalled();
  });

  it("constructs lazily on first .limit() call and returns the result", async () => {
    vi.clearAllMocks();
    vi.resetModules();
    const { quizzesRatelimit } = await import("./rate-limit");
    const result = await quizzesRatelimit.limit("user_321");
    expect(RatelimitConstructorMock).toHaveBeenCalledTimes(1);
    expect(limitMock).toHaveBeenCalledWith("user_321");
    expect(result).toEqual({ success: true });
  });

  it("quizzesRatelimit and summariesRatelimit are independent instances with separate state", async () => {
    vi.clearAllMocks();
    vi.resetModules();
    const { summariesRatelimit, quizzesRatelimit } = await import("./rate-limit");

    await summariesRatelimit.limit("user_789");
    expect(RatelimitConstructorMock).toHaveBeenCalledTimes(1);
    const firstCallArgs = RatelimitConstructorMock.mock.calls[0][0];

    RatelimitConstructorMock.mockClear();

    await quizzesRatelimit.limit("user_321");
    expect(RatelimitConstructorMock).toHaveBeenCalledTimes(1);
    const secondCallArgs = RatelimitConstructorMock.mock.calls[0][0];

    expect(firstCallArgs.prefix).toBe("ratelimit:summaries");
    expect(secondCallArgs.prefix).toBe("ratelimit:quizzes");
  });
});

describe("insightsRatelimit", () => {
  it("does not construct the Ratelimit client until first use", async () => {
    vi.clearAllMocks();
    vi.resetModules();
    await import("./rate-limit");
    expect(RatelimitConstructorMock).not.toHaveBeenCalled();
  });

  it("constructs lazily on first .limit() call and returns the result", async () => {
    vi.clearAllMocks();
    vi.resetModules();
    const { insightsRatelimit } = await import("./rate-limit");
    const result = await insightsRatelimit.limit("user_654");
    expect(RatelimitConstructorMock).toHaveBeenCalledTimes(1);
    expect(limitMock).toHaveBeenCalledWith("user_654");
    expect(result).toEqual({ success: true });
  });

  it("insightsRatelimit and quizzesRatelimit are independent instances with separate state", async () => {
    vi.clearAllMocks();
    vi.resetModules();
    const { quizzesRatelimit, insightsRatelimit } = await import("./rate-limit");

    await quizzesRatelimit.limit("user_321");
    expect(RatelimitConstructorMock).toHaveBeenCalledTimes(1);
    const firstCallArgs = RatelimitConstructorMock.mock.calls[0][0];

    RatelimitConstructorMock.mockClear();

    await insightsRatelimit.limit("user_654");
    expect(RatelimitConstructorMock).toHaveBeenCalledTimes(1);
    const secondCallArgs = RatelimitConstructorMock.mock.calls[0][0];

    expect(firstCallArgs.prefix).toBe("ratelimit:quizzes");
    expect(secondCallArgs.prefix).toBe("ratelimit:insights");
  });
});
