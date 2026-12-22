// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@clerk/nextjs/server", () => ({ auth: vi.fn() }));
vi.mock("@/lib/rate-limit", () => ({ notesRatelimit: { limit: vi.fn(), getRemaining: vi.fn() } }));

import { auth } from "@clerk/nextjs/server";
import { notesRatelimit } from "@/lib/rate-limit";
import { GET } from "./route";

describe("GET /api/notes/upload-quota", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(auth).mockResolvedValue({ userId: "user_123" } as never);
  });

  it("401 when unauthenticated", async () => {
    vi.mocked(auth).mockResolvedValue({ userId: null } as never);
    const res = await GET();
    expect(res.status).toBe(401);
    expect(notesRatelimit.getRemaining).not.toHaveBeenCalled();
  });

  it("returns { remaining, resetAt } without consuming the limit", async () => {
    const reset = Date.parse("2099-01-01T00:00:00Z");
    vi.mocked(notesRatelimit.getRemaining).mockResolvedValue({ remaining: 0, reset, limit: 20 });
    const res = await GET();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ remaining: 0, resetAt: "2099-01-01T00:00:00.000Z" });
    expect(notesRatelimit.getRemaining).toHaveBeenCalledWith("user_123");
    expect(notesRatelimit.limit).not.toHaveBeenCalled();
  });

  it("resetAt is null when the reset is unknown or past", async () => {
    vi.mocked(notesRatelimit.getRemaining).mockResolvedValue({ remaining: 7, reset: 0, limit: 20 });
    expect(await (await GET()).json()).toEqual({ remaining: 7, resetAt: null });
  });

  it("503 with an honest message when Redis is unreachable, not a bare 500", async () => {
    vi.mocked(notesRatelimit.getRemaining).mockRejectedValue(new Error("fetch failed"));
    const res = await GET();
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({
      error: { code: "SERVICE_UNAVAILABLE", message: "Can't check your upload limit right now. Try again in a moment." },
    });
  });
});
