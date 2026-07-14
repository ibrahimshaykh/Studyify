import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@clerk/nextjs/server", () => ({ auth: vi.fn() }));
vi.mock("@/lib/db", () => ({ connectDB: vi.fn().mockResolvedValue(undefined) }));

const findByIdMock = vi.fn();
vi.mock("@/models/conversation.model", () => ({
  Conversation: { findById: (...args: unknown[]) => findByIdMock(...args) },
}));

import { auth } from "@clerk/nextjs/server";
import { GET, DELETE } from "./route";

function ctx(id: string) {
  return { params: Promise.resolve({ id }) };
}

describe("GET /api/chat/conversations/[id]", () => {
  beforeEach(() => {
    vi.mocked(auth).mockResolvedValue({ userId: "user_123" } as never);
  });

  it("returns 400 for a malformed id", async () => {
    const res = await GET(new Request("http://localhost/api/chat/conversations/bad"), ctx("bad"));
    expect(res.status).toBe(400);
  });

  it("returns 404 when the conversation doesn't exist", async () => {
    findByIdMock.mockResolvedValue(null);
    const res = await GET(
      new Request("http://localhost/api/chat/conversations/507f1f77bcf86cd799439011"),
      ctx("507f1f77bcf86cd799439011")
    );
    expect(res.status).toBe(404);
  });

  it("returns 403 when owned by another user", async () => {
    findByIdMock.mockResolvedValue({ userId: "someone_else" });
    const res = await GET(
      new Request("http://localhost/api/chat/conversations/507f1f77bcf86cd799439011"),
      ctx("507f1f77bcf86cd799439011")
    );
    expect(res.status).toBe(403);
  });

  it("returns the full conversation when owned by the caller", async () => {
    findByIdMock.mockResolvedValue({ userId: "user_123", title: "Chat 1", messages: [] });
    const res = await GET(
      new Request("http://localhost/api/chat/conversations/507f1f77bcf86cd799439011"),
      ctx("507f1f77bcf86cd799439011")
    );
    expect(res.status).toBe(200);
  });
});

describe("DELETE /api/chat/conversations/[id]", () => {
  beforeEach(() => {
    vi.mocked(auth).mockResolvedValue({ userId: "user_123" } as never);
  });

  it("returns 403 when owned by another user", async () => {
    findByIdMock.mockResolvedValue({ userId: "someone_else" });
    const res = await DELETE(
      new Request("http://localhost/api/chat/conversations/507f1f77bcf86cd799439011", { method: "DELETE" }),
      ctx("507f1f77bcf86cd799439011")
    );
    expect(res.status).toBe(403);
  });

  it("deletes the conversation when owned by the caller", async () => {
    const deleteOneMock = vi.fn().mockResolvedValue(undefined);
    findByIdMock.mockResolvedValue({ userId: "user_123", _id: "507f1f77bcf86cd799439011", deleteOne: deleteOneMock });
    const res = await DELETE(
      new Request("http://localhost/api/chat/conversations/507f1f77bcf86cd799439011", { method: "DELETE" }),
      ctx("507f1f77bcf86cd799439011")
    );
    expect(res.status).toBe(200);
    expect(deleteOneMock).toHaveBeenCalled();
  });
});
