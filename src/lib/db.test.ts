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

  it("rejects (never throws) on an invalid DNS server and stays unconfigured", async () => {
    process.env.MONGODB_DNS_SERVERS = "not-an-ip";
    const dns = await import("node:dns");
    const mongoose = (await import("mongoose")).default;
    vi.mocked(dns.setServers).mockImplementationOnce(() => {
      throw new TypeError("Invalid IP address: not-an-ip");
    });
    const { connectDB } = await import("./db");
    let p: Promise<unknown> | undefined;
    expect(() => {
      p = connectDB();
    }).not.toThrow();
    await expect(p).rejects.toThrow("MONGODB_DNS_SERVERS");
    expect(mongoose.connect).not.toHaveBeenCalled();
    // not marked configured: a later call with a valid value applies it
    process.env.MONGODB_DNS_SERVERS = "1.1.1.1";
    await connectDB();
    expect(dns.setServers).toHaveBeenLastCalledWith(["1.1.1.1"]);
  });

  it("drops empty entries from the list", async () => {
    process.env.MONGODB_DNS_SERVERS = "1.1.1.1,,";
    const dns = await import("node:dns");
    const { connectDB } = await import("./db");
    await connectDB();
    expect(dns.setServers).toHaveBeenCalledWith(["1.1.1.1"]);
  });

  it("treats a whitespace-only value as unset", async () => {
    process.env.MONGODB_DNS_SERVERS = "   ";
    const dns = await import("node:dns");
    const { connectDB } = await import("./db");
    await connectDB();
    expect(dns.setServers).not.toHaveBeenCalled();
  });

  it("applies the DNS override once per process", async () => {
    process.env.MONGODB_DNS_SERVERS = "1.1.1.1";
    const dns = await import("node:dns");
    const { connectDB } = await import("./db");
    await connectDB();
    delete (globalThis as { _mongooseConn?: unknown })._mongooseConn;
    await connectDB();
    expect(dns.setServers).toHaveBeenCalledTimes(1);
  });
});
