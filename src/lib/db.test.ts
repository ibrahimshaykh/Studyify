import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("mongoose", () => {
  const connect = vi.fn().mockResolvedValue({ connection: { readyState: 1 } });
  return {
    default: { connect, connection: { readyState: 0 } },
  };
});

vi.mock("node:dns", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:dns")>();
  const setServers = vi.fn();
  return { ...actual, default: { ...actual, setServers }, setServers };
});

describe("connectDB", () => {
  beforeEach(() => {
    vi.resetModules();
    delete (globalThis as any)._mongooseConn;
    process.env.MONGODB_URI = "mongodb://localhost:27017/studify-test";
    delete process.env.MONGODB_DNS_SERVERS;
    vi.clearAllMocks();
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

  it("sets custom DNS servers when MONGODB_DNS_SERVERS is set", async () => {
    process.env.MONGODB_DNS_SERVERS = "1.1.1.1, 8.8.8.8";
    const dns = await import("node:dns");
    const { connectDB } = await import("./db");
    await connectDB();
    expect(dns.setServers).toHaveBeenCalledWith(["1.1.1.1", "8.8.8.8"]);
  });

  it("does not touch DNS when unset", async () => {
    const dns = await import("node:dns");
    const { connectDB } = await import("./db");
    await connectDB();
    expect(dns.setServers).not.toHaveBeenCalled();
  });
});
