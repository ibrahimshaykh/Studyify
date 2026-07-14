import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("mongoose", () => {
  const connect = vi.fn().mockResolvedValue({ connection: { readyState: 1 } });
  return {
    default: { connect, connection: { readyState: 0 } },
  };
});

describe("connectDB", () => {
  beforeEach(() => {
    vi.resetModules();
    delete (globalThis as any)._mongooseConn;
    process.env.MONGODB_URI = "mongodb://localhost:27017/studify-test";
  });

  it("throws a clear error when MONGODB_URI is missing", async () => {
    delete process.env.MONGODB_URI;
    const { connectDB } = await import("./db");
    await expect(connectDB()).rejects.toThrow("MONGODB_URI");
  });

  it("connects using the configured URI", async () => {
    const mongoose = (await import("mongoose")).default;
    const { connectDB } = await import("./db");
    await connectDB();
    expect(mongoose.connect).toHaveBeenCalledWith(
      "mongodb://localhost:27017/studify-test"
    );
  });
});
