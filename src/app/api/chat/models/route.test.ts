import { describe, it, expect, vi } from "vitest";

vi.mock("@clerk/nextjs/server", () => ({ auth: vi.fn() }));
vi.mock("@/lib/ai-providers", () => ({
  listModels: vi.fn().mockReturnValue([{ id: "qwen-3.8-27b", label: "Qwen (fast responses)", provider: "groq", available: true }]),
}));

import { auth } from "@clerk/nextjs/server";
import { GET } from "./route";

describe("GET /api/chat/models", () => {
  it("returns 401 when unauthenticated", async () => {
    vi.mocked(auth).mockResolvedValue({ userId: null } as never);
    const res = await GET();
    expect(res.status).toBe(401);
  });

  it("returns the model list when authenticated", async () => {
    vi.mocked(auth).mockResolvedValue({ userId: "user_123" } as never);
    const res = await GET();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.models).toHaveLength(1);
  });
});
