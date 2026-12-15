import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("./usage", () => ({ getUsage: vi.fn(), studentTimeZone: vi.fn() }));

import { getUsage, studentTimeZone } from "./usage";
import { allowanceBlock } from "./guard";

const RESET = "2099-01-01T00:00:00.000Z";
const usage = (fastUsed: number) => [
  { modelId: "qwen-3.8-27b" as const, label: "Qwen (fast responses)", used: fastUsed, allowance: 50_000, resetAt: RESET },
  { modelId: "gpt-oss-120b" as const, label: "GPT (deeper analysis)", used: 0, allowance: 25_000, resetAt: RESET },
];

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(studentTimeZone).mockResolvedValue("Asia/Karachi");
});

describe("allowanceBlock", () => {
  it("null while the model has allowance left (read on the student's remembered day)", async () => {
    vi.mocked(getUsage).mockResolvedValue(usage(49_999));
    await expect(allowanceBlock("user_a", "qwen-3.8-27b")).resolves.toBeNull();
    expect(studentTimeZone).toHaveBeenCalledWith("user_a");
    expect(getUsage).toHaveBeenCalledWith("user_a", "Asia/Karachi");
  });

  it("429 ALLOWANCE_REACHED with the server's numbers when used up; no alternative model", async () => {
    vi.mocked(getUsage).mockResolvedValue(usage(50_000));
    const res = await allowanceBlock("user_a", "qwen-3.8-27b");
    expect(res?.status).toBe(429);
    const body = await res!.json();
    expect(body.error).toMatchObject({
      code: "ALLOWANCE_REACHED",
      message: "You've used today's allowance for Qwen (fast responses).",
      used: 50_000,
      allowance: 50_000,
      resetAt: RESET,
    });
    expect(body.error.alternative).toBeUndefined();
  });
});
