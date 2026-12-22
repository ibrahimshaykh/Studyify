// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";
import { MAX_FILE_SIZE, MAX_USER_STORAGE_BYTES } from "@/lib/constants";

vi.mock("@clerk/nextjs/server", () => ({ auth: vi.fn() }));
vi.mock("@/lib/db", () => ({ connectDB: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/lib/rate-limit", () => ({
  notesRatelimit: { limit: vi.fn().mockResolvedValue({ success: true }), getRemaining: vi.fn() },
}));
const findMock = vi.fn();
vi.mock("@/models/note.model", () => ({ Note: { find: (...a: unknown[]) => findMock(...a) } }));

type Opts = {
  body: unknown;
  request: Request;
  onBeforeGenerateToken: (p: string, c: string | null, m: boolean) => Promise<Record<string, unknown>>;
  onUploadCompleted?: unknown;
};
let lastOpts: Opts | null = null;
const handleUploadMock = vi.fn();
vi.mock("@vercel/blob/client", () => ({
  handleUpload: (o: Opts) => handleUploadMock(o),
}));

import { auth } from "@clerk/nextjs/server";
import { notesRatelimit } from "@/lib/rate-limit";
import { POST } from "./route";

const TOKEN_BODY = {
  type: "blob.generate-client-token",
  payload: { pathname: "notes/user_123/a.pdf", multipart: false, clientPayload: null },
};

function req(body: unknown = TOKEN_BODY, raw?: string) {
  return new Request("http://localhost/api/notes/upload", {
    method: "POST",
    body: raw ?? JSON.stringify(body),
  });
}

describe("POST /api/notes/upload", () => {
  beforeEach(() => {
    lastOpts = null;
    vi.mocked(auth).mockResolvedValue({ userId: "user_123" } as never);
    vi.mocked(notesRatelimit.limit).mockClear();
    vi.mocked(notesRatelimit.getRemaining).mockResolvedValue({ remaining: 5, reset: Date.now() + 60_000, limit: 20 });
    findMock.mockReturnValue({ select: vi.fn().mockResolvedValue([]) });
    handleUploadMock.mockReset();
    handleUploadMock.mockImplementation(async (o: Opts) => {
      lastOpts = o;
      const cfg = await o.onBeforeGenerateToken(
        (o.body as typeof TOKEN_BODY).payload.pathname,
        null,
        false
      );
      return { type: "blob.generate-client-token", clientToken: "tok", cfg };
    });
  });

  it("returns 401 when unauthenticated", async () => {
    vi.mocked(auth).mockResolvedValue({ userId: null } as never);
    const res = await POST(req());
    expect(res.status).toBe(401);
    expect((await res.json()).error.code).toBe("UNAUTHORIZED");
  });

  it("returns 400 INVALID_JSON for malformed JSON", async () => {
    const res = await POST(req(undefined, "{nope"));
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("INVALID_JSON");
  });

  it("checks the upload limit without consuming it (POST /api/notes is the single consumer)", async () => {
    const res = await POST(req());
    expect(res.status).toBe(200);
    expect(notesRatelimit.getRemaining).toHaveBeenCalledWith("user_123");
    expect(notesRatelimit.limit).not.toHaveBeenCalled();
  });

  it("nothing left -> 429 RATE_LIMITED JSON with the reset, still without consuming", async () => {
    const reset = Date.now() + 90_000;
    vi.mocked(notesRatelimit.getRemaining).mockResolvedValueOnce({ remaining: 0, reset, limit: 20 });
    const res = await POST(req());
    expect(res.status).toBe(429);
    const body = await res.json();
    expect(body.error).toMatchObject({ code: "RATE_LIMITED", message: "You've uploaded a lot of files.", resetAt: new Date(reset).toISOString() });
    expect(body.error.retryAfterSeconds).toBeGreaterThanOrEqual(89);
    expect(notesRatelimit.limit).not.toHaveBeenCalled();
  });

  it("Redis unreachable -> 503 SERVICE_UNAVAILABLE, not the generic 400 catch-all", async () => {
    vi.mocked(notesRatelimit.getRemaining).mockRejectedValueOnce(new Error("fetch failed"));
    const res = await POST(req());
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({
      error: { code: "SERVICE_UNAVAILABLE", message: "Uploads are temporarily unavailable. Please try again in a moment." },
    });
  });

  it("returns 403 when pathname is outside the caller's prefix", async () => {
    const res = await POST(
      req({ ...TOKEN_BODY, payload: { ...TOKEN_BODY.payload, pathname: "notes/user_999/a.pdf" } })
    );
    expect(res.status).toBe(403);
  });

  it.each(["notes/user_123/../user_999/a.pdf", "notes/user_123/%2e%2e/a.pdf", "notes/user_123/a/b.pdf", "notes/user_123/a.exe"])(
    "rejects pathname %s",
    async (pathname) => {
      const res = await POST(req({ ...TOKEN_BODY, payload: { ...TOKEN_BODY.payload, pathname } }));
      expect([400, 403]).toContain(res.status);
    }
  );

  it("returns 413 when the user's storage quota is full", async () => {
    findMock.mockReturnValue({
      select: vi.fn().mockResolvedValue([{ sizeBytes: MAX_USER_STORAGE_BYTES }]),
    });
    const res = await POST(req());
    expect(res.status).toBe(413);
  });

  it("returns token config: public-safe suffix, size cap, csv allowed, userId payload", async () => {
    const res = await POST(req());
    expect(res.status).toBe(200);
    const { cfg } = await res.json();
    expect(cfg.maximumSizeInBytes).toBe(MAX_FILE_SIZE);
    expect(cfg.addRandomSuffix).toBe(true);
    expect(cfg.validUntil).toBeGreaterThan(Date.now());
    expect(cfg.validUntil).toBeLessThanOrEqual(Date.now() + 10 * 60 * 1000);
    expect(cfg.allowedContentTypes).toEqual(
      expect.arrayContaining(["text/csv", "application/vnd.ms-excel", "application/pdf", "text/plain"])
    );
    expect(JSON.parse(cfg.tokenPayload)).toEqual({ userId: "user_123" });
    expect(lastOpts?.onUploadCompleted).toBeUndefined();
  });

  it("returns 400 when handleUpload rejects", async () => {
    handleUploadMock.mockRejectedValueOnce(new Error("bad event"));
    const res = await POST(req());
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("UPLOAD_REJECTED");
  });
});
