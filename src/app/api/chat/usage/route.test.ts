import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@clerk/nextjs/server", () => ({ auth: vi.fn() }));
vi.mock("@/lib/db", () => ({ connectDB: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/lib/usage/usage", () => ({ getUsage: vi.fn(), studentTimeZone: vi.fn() }));
vi.mock("@/lib/rate-limit", () => ({ usageRatelimit: { limit: vi.fn() } }));

import { auth } from "@clerk/nextjs/server";
import { connectDB } from "@/lib/db";
import { getUsage, studentTimeZone } from "@/lib/usage/usage";
import { usageRatelimit } from "@/lib/rate-limit";
import { GET } from "./route";

const MODELS = [
  { modelId: "qwen-3.8-27b", label: "Qwen (fast responses)", used: 12_400, allowance: 50_000, resetAt: "2026-12-15T19:00:00.000Z" },
  { modelId: "gpt-oss-120b", label: "GPT (deeper analysis)", used: 0, allowance: 25_000, resetAt: "2026-12-15T19:00:00.000Z" },
];

const get = (query = "") => GET(new Request(`http://localhost/api/chat/usage${query}`));

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(auth).mockResolvedValue({ userId: "user_123" } as never);
  vi.mocked(studentTimeZone).mockImplementation(async (_u, tz) => (typeof tz === "string" ? tz : "UTC"));
  vi.mocked(getUsage).mockResolvedValue(MODELS as never);
  vi.mocked(usageRatelimit.limit).mockResolvedValue({ success: true } as never);
});

describe("GET /api/chat/usage", () => {
  it("401 when signed out; nothing read", async () => {
    vi.mocked(auth).mockResolvedValue({ userId: null } as never);
    const res = await get();
    expect(res.status).toBe(401);
    expect((await res.json()).error.code).toBe("UNAUTHORIZED");
    expect(getUsage).not.toHaveBeenCalled();
  });

  it("returns both models' usage and computed allowance for the signed-in user only", async () => {
    const res = await get("?timeZone=Asia%2FKarachi");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ models: MODELS });
    expect(connectDB).toHaveBeenCalled();
    expect(studentTimeZone).toHaveBeenCalledWith("user_123", "Asia/Karachi");
    expect(getUsage).toHaveBeenCalledWith("user_123", "Asia/Karachi");
  });

  it("rate limited per user: 429 RATE_LIMITED, nothing read or stored", async () => {
    vi.mocked(usageRatelimit.limit).mockResolvedValue({ success: false, reset: Date.now() + 30_000 } as never);
    const res = await get("?timeZone=UTC");
    expect(res.status).toBe(429);
    expect((await res.json()).error.code).toBe("RATE_LIMITED");
    expect(usageRatelimit.limit).toHaveBeenCalledWith("user_123");
    expect(studentTimeZone).not.toHaveBeenCalled();
    expect(getUsage).not.toHaveBeenCalled();
  });

  it("the requested zone only goes through the stored-zone rule; the answer uses the stored zone", async () => {
    vi.mocked(studentTimeZone).mockResolvedValue("Pacific/Kiritimati");
    await get("?timeZone=Etc%2FGMT%2B12");
    expect(studentTimeZone).toHaveBeenCalledWith("user_123", "Etc/GMT+12");
    expect(getUsage).toHaveBeenCalledWith("user_123", "Pacific/Kiritimati");
  });

  it("the user id comes from Clerk, never from the query", async () => {
    await get("?timeZone=UTC&userId=user_other");
    expect(getUsage).toHaveBeenCalledWith("user_123", "UTC");
  });

  it("without a timeZone the remembered one is used", async () => {
    await get();
    expect(studentTimeZone).toHaveBeenCalledWith("user_123", undefined);
  });

  it("400 for an over-long timeZone", async () => {
    const res = await get(`?timeZone=${"x".repeat(65)}`);
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("INVALID_QUERY");
  });

  it("is never cached", async () => {
    const res = await get();
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("503 USAGE_UNAVAILABLE, not a bare 500, when the rate limiter itself can't reach Redis", async () => {
    vi.mocked(usageRatelimit.limit).mockRejectedValue(new Error("fetch failed"));
    const res = await get();
    expect(res.status).toBe(503);
    expect((await res.json()).error.code).toBe("USAGE_UNAVAILABLE");
    expect(studentTimeZone).not.toHaveBeenCalled();
  });

  it("503 USAGE_UNAVAILABLE when getUsage comes back empty (Redis unreachable, fails closed)", async () => {
    vi.mocked(getUsage).mockResolvedValue([]);
    const res = await get();
    expect(res.status).toBe(503);
    expect((await res.json()).error.code).toBe("USAGE_UNAVAILABLE");
  });
});
