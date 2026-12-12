// src/lib/net/ip-policy.ts
//
// Address and URL policy for fetching user-supplied web URLs (spec section 5.3).
// Pure and synchronous, with no undici import, so API routes can use
// `assertFetchableUrl` as a cheap syntactic pre-check.
import { isIP } from "node:net";
import ipaddr from "ipaddr.js";
import { IngestError } from "@/lib/rag/errors";

export const MAX_URL_LENGTH = 2048;
const MAX_HOSTNAME_LENGTH = 253;

// All allocated IPv6 global unicast space. Anything outside it (IPv4-compatible
// ::a.b.c.d, discard 100::/64, ...) is never a legitimate public web server.
const IPV6_GLOBAL_UNICAST = ipaddr.parseCIDR("2000::/3");
// RFC 6052 well-known NAT64 prefix: the last 32 bits are an IPv4 address that a
// NAT64 gateway would connect to, so it is judged by that embedded address.
const NAT64_WELL_KNOWN = ipaddr.parseCIDR("64:ff9b::/96");

// Names that only ever resolve inside a private network. DNS answers are checked
// anyway; this just fails fast with a clear code.
const INTERNAL_SUFFIXES = [".localhost", ".local", ".internal", ".home.arpa"];

function isPublicParsed(addr: ipaddr.IPv4 | ipaddr.IPv6): boolean {
  if (addr.kind() === "ipv4") return addr.range() === "unicast";
  const v6 = addr as ipaddr.IPv6;
  if (v6.match(NAT64_WELL_KNOWN)) {
    const [hi, lo] = [v6.parts[6], v6.parts[7]];
    return isPublicParsed(new ipaddr.IPv4([hi >> 8, hi & 0xff, lo >> 8, lo & 0xff]));
  }
  // Everything else must be plain global unicast: this rejects 6to4 (2002::/16),
  // Teredo (2001::/32), RFC 6145, local-use NAT64 and documentation ranges,
  // because `range()` names those instead of "unicast".
  return v6.match(IPV6_GLOBAL_UNICAST) && v6.range() === "unicast";
}

/**
 * True only for a canonical IPv4/IPv6 address that is public unicast.
 * IPv4-mapped IPv6 (::ffff:a.b.c.d) is judged by its IPv4 address. Anything
 * unparseable or non-canonical (e.g. "127.1") is treated as not public.
 */
export function isPublicAddress(ip: string): boolean {
  if (typeof ip !== "string" || isIP(ip) === 0) return false;
  try {
    // process() unwraps IPv4-mapped IPv6 into an IPv4 address.
    return isPublicParsed(ipaddr.process(ip));
  } catch {
    return false;
  }
}

/**
 * Synchronous URL policy: http/https only, default ports only (none/80/443),
 * no credentials, IP-literal hosts must be public unicast, no localhost or
 * internal/single-label names. Returns the WHATWG-normalised URL, so shorthand
 * IPv4 forms ("http://2130706433", "http://0x7f.1") are checked as dotted quads.
 * DNS answers are checked later by the fetch dispatcher.
 */
export function assertFetchableUrl(raw: string): URL {
  if (typeof raw !== "string" || raw.length > MAX_URL_LENGTH) {
    throw new IngestError("URL_INVALID", "url too long");
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new IngestError("URL_INVALID", "unparseable url");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new IngestError("URL_INVALID", "unsupported scheme");
  }
  if (url.username !== "" || url.password !== "") {
    throw new IngestError("URL_INVALID", "credentials in url");
  }
  if (url.port !== "" && url.port !== "80" && url.port !== "443") {
    throw new IngestError("URL_BLOCKED", "non-default port");
  }

  let host = url.hostname;
  if (host.startsWith("[") && host.endsWith("]")) host = host.slice(1, -1);
  if (isIP(host) !== 0) {
    if (!isPublicAddress(host)) throw new IngestError("URL_BLOCKED", "non-public ip literal");
    return url;
  }

  const name = host.endsWith(".") ? host.slice(0, -1) : host;
  if (name.length === 0 || name.length > MAX_HOSTNAME_LENGTH) {
    throw new IngestError("URL_INVALID", "bad hostname length");
  }
  if (name === "localhost" || INTERNAL_SUFFIXES.some((s) => name.endsWith(s))) {
    throw new IngestError("URL_BLOCKED", "internal hostname");
  }
  if (!name.includes(".")) {
    throw new IngestError("URL_BLOCKED", "single-label hostname");
  }
  return url;
}
