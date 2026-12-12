// @vitest-environment node
import { describe, it, expect } from "vitest";
import { isPublicAddress, assertFetchableUrl } from "./ip-policy";
import { IngestError } from "@/lib/rag/errors";

function codeOf(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (err) {
    if (err instanceof IngestError) return err.code;
    throw err;
  }
  return undefined;
}

describe("isPublicAddress", () => {
  it.each([
    "127.0.0.1",
    "0.0.0.0",
    "10.1.2.3",
    "172.16.0.1",
    "172.31.255.255",
    "192.168.1.1",
    "100.64.0.1",
    "169.254.169.254",
    "224.0.0.1",
    "255.255.255.255",
    "::1",
    "::",
    "fc00::1",
    "fd12::1",
    "fe80::1",
    "::ffff:127.0.0.1",
    "::ffff:10.0.0.1",
    "64:ff9b::7f00:1",
  ])("rejects non-public %s", (ip) => {
    expect(isPublicAddress(ip)).toBe(false);
  });

  it.each(["93.184.216.34", "1.1.1.1", "2606:4700:4700::1111"])("accepts public %s", (ip) => {
    expect(isPublicAddress(ip)).toBe(true);
  });

  // Extra bypass forms beyond the brief's table.
  it.each([
    "0.1.2.3", // 0/8 "this network"
    "192.0.2.1", // TEST-NET-1
    "198.18.0.1", // benchmarking
    "240.0.0.1", // class E
    "::7f00:1", // deprecated IPv4-compatible ::127.0.0.1
    "::a9fe:a9fe", // IPv4-compatible ::169.254.169.254
    "2002:7f00:1::1", // 6to4 embedding 127.0.0.1
    "2002:0808:0808::1", // 6to4 even with a public v4 (deprecated, never needed)
    "2001:0:4136:e378:8000:63bf:3fff:fdd2", // Teredo
    "64:ff9b:1::a00:1", // RFC 8215 local-use NAT64
    "64:ff9b::a9fe:a9fe", // NAT64 of 169.254.169.254
    "::ffff:0:7f00:1", // RFC 6145 IPv4-translated
    "fec0::1", // deprecated site-local
    "100::1", // discard-only
    "2001:db8::1", // documentation
    "ff02::1", // multicast
    "fe80::1%eth0", // link-local with zone id
    "::ffff:169.254.169.254",
    "not-an-ip",
    "",
    "127.1", // non-canonical forms are not trusted
    "0x7f.0.0.1",
  ])("rejects %s", (ip) => {
    expect(isPublicAddress(ip)).toBe(false);
  });

  it("accepts NAT64 (64:ff9b::/96) only when the embedded IPv4 is public", () => {
    expect(isPublicAddress("64:ff9b::808:808")).toBe(true); // 8.8.8.8
    expect(isPublicAddress("64:ff9b::a00:5")).toBe(false); // 10.0.0.5
  });

  it("accepts an IPv4-mapped public address", () => {
    expect(isPublicAddress("::ffff:1.1.1.1")).toBe(true);
  });
});

describe("assertFetchableUrl", () => {
  it.each([
    ["file:///etc/passwd", "URL_INVALID"],
    ["ftp://x", "URL_INVALID"],
    ["javascript:alert(1)", "URL_INVALID"],
    ["http://user:pw@example.com", "URL_INVALID"],
    ["http://user@example.com", "URL_INVALID"],
    ["not a url", "URL_INVALID"],
    ["http://example.com:8080", "URL_BLOCKED"],
    ["http://127.0.0.1", "URL_BLOCKED"],
    ["http://2130706433", "URL_BLOCKED"],
    ["http://0x7f.1", "URL_BLOCKED"],
    ["http://0177.0.0.1", "URL_BLOCKED"],
    ["http://127.1", "URL_BLOCKED"],
    ["http://[::1]", "URL_BLOCKED"],
    ["http://[::ffff:127.0.0.1]/", "URL_BLOCKED"],
    ["http://[64:ff9b::a9fe:a9fe]/", "URL_BLOCKED"],
    ["http://169.254.169.254/latest/meta-data/", "URL_BLOCKED"],
    ["http://localhost", "URL_BLOCKED"],
    ["http://LOCALHOST./", "URL_BLOCKED"],
    ["http://localhost.:80/", "URL_BLOCKED"],
    ["http://app.localhost", "URL_BLOCKED"],
    ["http://intranet/", "URL_BLOCKED"],
    ["http://intranet./", "URL_BLOCKED"],
    ["http://printer.local/", "URL_BLOCKED"],
    ["http://metadata.google.internal/", "URL_BLOCKED"],
  ])("rejects %s with %s", (raw, code) => {
    expect(codeOf(() => assertFetchableUrl(raw))).toBe(code);
  });

  it("rejects hostnames longer than 253 characters", () => {
    const host = `${"a".repeat(60)}.`.repeat(5) + "com";
    expect(codeOf(() => assertFetchableUrl(`https://${host}/`))).toBe("URL_INVALID");
  });

  it("rejects URLs longer than 2048 characters", () => {
    expect(codeOf(() => assertFetchableUrl(`https://example.com/${"a".repeat(2050)}`))).toBe(
      "URL_INVALID",
    );
  });

  it.each([
    "https://en.wikipedia.org/wiki/Cell",
    "http://example.com:80/",
    "https://example.com:443/a?b=c#d",
    "https://93.184.216.34/",
    "https://[2606:4700:4700::1111]/",
  ])("accepts %s", (raw) => {
    const url = assertFetchableUrl(raw);
    expect(url).toBeInstanceOf(URL);
  });

  it("returns the normalised URL", () => {
    expect(assertFetchableUrl("HTTPS://EN.Wikipedia.org:443/wiki/Cell").href).toBe(
      "https://en.wikipedia.org/wiki/Cell",
    );
  });

  it("never leaks the address in the error message", () => {
    try {
      assertFetchableUrl("http://10.9.8.7/");
      expect.unreachable();
    } catch (err) {
      expect((err as Error).message).not.toContain("10.9.8.7");
    }
  });
});
