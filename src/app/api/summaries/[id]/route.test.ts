import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@clerk/nextjs/server", () => ({ auth: vi.fn() }));
vi.mock("@/lib/db", () => ({ connectDB: vi.fn().mockResolvedValue(undefined) }));

const findByIdSummaryMock = vi.fn();
vi.mock("@/models/summary.model", () => ({
  Summary: {
    findById: (...args: unknown[]) => findByIdSummaryMock(...args),
  },
}));

import { auth } from "@clerk/nextjs/server";
import { DELETE } from "./route";

function ctx(id: string) {
  return { params: Promise.resolve({ id }) };
}

describe("DELETE /api/summaries/[id]", () => {
  beforeEach(() => {
    vi.mocked(auth).mockResolvedValue({ userId: "user_123" } as never);
  });

  it("returns 400 for a malformed id", async () => {
    const res = await DELETE(new Request("http://localhost", { method: "DELETE" }), ctx("bad"));
    expect(res.status).toBe(400);
  });

  it("returns 404 when the summary doesn't exist", async () => {
    findByIdSummaryMock.mockResolvedValue(null);
    const res = await DELETE(
      new Request("http://localhost", { method: "DELETE" }),
      ctx("507f1f77bcf86cd799439011")
    );
    expect(res.status).toBe(404);
  });

  it("returns 403 when owned by another user", async () => {
    findByIdSummaryMock.mockResolvedValue({ userId: "someone_else" });
    const res = await DELETE(
      new Request("http://localhost", { method: "DELETE" }),
      ctx("507f1f77bcf86cd799439011")
    );
    expect(res.status).toBe(403);
  });

  it("deletes the summary when owned by the caller", async () => {
    const deleteOneMock = vi.fn().mockResolvedValue(undefined);
    findByIdSummaryMock.mockResolvedValue({ userId: "user_123", deleteOne: deleteOneMock });
    const res = await DELETE(
      new Request("http://localhost", { method: "DELETE" }),
      ctx("507f1f77bcf86cd799439011")
    );
    expect(res.status).toBe(200);
    expect(deleteOneMock).toHaveBeenCalled();
  });
});
