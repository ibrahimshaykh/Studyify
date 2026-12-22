import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("./usage", () => ({ getUsage: vi.fn(), studentTimeZone: vi.fn(), usageMeter: vi.fn(() => ({ reserve: vi.fn() })) }));

import { getUsage, studentTimeZone, usageMeter } from "./usage";
import { allowanceErrorResponse, generationBudget } from "./guard";
import { AllowanceExceededError } from "./types";

const RESET = "2099-01-01T00:00:00.000Z";
const fast = (used: number) => ({ modelId: "qwen-3.8-27b" as const, label: "Qwen (fast responses)", used, allowance: 50_000, resetAt: RESET });
const deep = { modelId: "gpt-oss-120b" as const, label: "GPT (deeper analysis)", used: 0, allowance: 25_000, resetAt: RESET };

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(studentTimeZone).mockResolvedValue("Asia/Karachi");
});

describe("generationBudget", () => {
  it("with allowance left: a meter for the model on the student's stored zone", async () => {
    vi.mocked(getUsage).mockResolvedValue([fast(49_999), deep]);
    const budget = await generationBudget("user_a", "qwen-3.8-27b");
    expect(budget.blocked).toBeNull();
    expect(budget.meter).toBeDefined();
    expect(studentTimeZone).toHaveBeenCalledWith("user_a");
    expect(getUsage).toHaveBeenCalledWith("user_a", "Asia/Karachi");
    expect(usageMeter).toHaveBeenCalledWith("user_a", "qwen-3.8-27b", "Asia/Karachi");
  });

  it("used up: 429 ALLOWANCE_REACHED with the server's numbers; no alternative model", async () => {
    vi.mocked(getUsage).mockResolvedValue([fast(50_000), deep]);
    const { blocked } = await generationBudget("user_a", "qwen-3.8-27b");
    expect(blocked?.status).toBe(429);
    const body = await blocked!.json();
    expect(body.error).toMatchObject({
      code: "ALLOWANCE_REACHED",
      message: "You've used today's allowance for Qwen (fast responses).",
      used: 50_000,
      allowance: 50_000,
      resetAt: RESET,
    });
    expect(body.error.alternative).toBeUndefined();
  });

  it("fails closed (503) when the model's usage entry is missing", async () => {
    vi.mocked(getUsage).mockResolvedValue([deep]);
    const { blocked } = await generationBudget("user_a", "qwen-3.8-27b");
    expect(blocked?.status).toBe(503);
    expect((await blocked!.json()).error.code).toBe("USAGE_UNAVAILABLE");
  });
});

describe("allowanceErrorResponse", () => {
  it("maps an AllowanceExceededError (directly or as the cause) to the 429; anything else to null", async () => {
    const err = new AllowanceExceededError(fast(49_000));
    const wrapped = new Error(err.message, { cause: err });
    for (const e of [err, wrapped]) {
      const res = allowanceErrorResponse(e);
      expect(res?.status).toBe(429);
      expect((await res!.json()).error).toMatchObject({ code: "ALLOWANCE_REACHED", used: 49_000 });
    }
    expect(allowanceErrorResponse(new Error("other"))).toBeNull();
  });
});
