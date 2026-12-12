// src/lib/net/safe-fetch.ts
//
// SSRF-safe fetch for user-supplied web URLs (spec section 5.3). Layers:
//   1. assertFetchableUrl: scheme / port / credentials / IP-literal / name policy,
//      re-run on every redirect hop.
//   2. Dispatcher lookup: every DNS answer must pass the address policy, and the
//      validated answers are handed straight to the socket (pinned: no second
//      resolution, which defeats DNS rebinding).
//   3. Dispatcher connector: IP-literal origins are checked before connecting
//      (net.connect skips `lookup` for them), and the connected socket's
//      remoteAddress is checked again before any HTTP bytes are written.
import dns from "node:dns";
import { isIP, type LookupFunction } from "node:net";
import { Agent, buildConnector, fetch as undiciFetch, type Dispatcher } from "undici";
import { IngestError } from "@/lib/rag/errors";
import { assertFetchableUrl, isPublicAddress } from "./ip-policy";

export { assertFetchableUrl, isPublicAddress } from "./ip-policy";

export const USER_AGENT = "StudyifyBot/1.0";
const NETWORK_TIMEOUT_MS = 10_000;
const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_MAX_BYTES = 5 * 1024 * 1024;
const DEFAULT_MAX_REDIRECTS = 3;

const ALLOWED_CONTENT_TYPES = new Set(["text/html", "application/xhtml+xml", "text/plain"]);
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export type ResolvedAddress = { address: string; family: number };
export type Resolver = (hostname: string) => Promise<ResolvedAddress[]>;

export interface SafeDispatcherOptions {
  /** DNS resolver returning every A/AAAA answer. Default: dns.lookup(all: true). */
  resolve?: Resolver;
  /** Address policy. Default: isPublicAddress. Tests widen it for a 127.0.0.1 fixture. */
  isAllowedAddress?: (ip: string) => boolean;
}

/** Raised inside the dispatcher when an address fails the policy. */
export class BlockedAddressError extends Error {
  readonly code = "ERR_SSRF_BLOCKED";
  constructor() {
    super("address blocked by policy");
    this.name = "BlockedAddressError";
  }
}

const defaultResolve: Resolver = (hostname) => dns.promises.lookup(hostname, { all: true });

function notFound(hostname: string): NodeJS.ErrnoException {
  return Object.assign(new Error(`no usable address for ${hostname}`), { code: "ENOTFOUND" });
}

/** Exported for tests only. */
export function makeLookup(resolve: Resolver, allowed: (ip: string) => boolean): LookupFunction {
  return (hostname, options, callback) => {
    // The callback runs exactly once and outside the promise chain: if it throws, that
    // must not surface as an unhandled rejection or be re-entered with a second answer.
    let called = false;
    const finish = (err: NodeJS.ErrnoException | null, address: string | { address: string; family: number }[], family?: number) => {
      if (called) return;
      called = true;
      try {
        (callback as (...a: unknown[]) => void)(err, address, family);
      } catch {
        // net/undici never throw from here; nothing sensible to do with a throwing callback.
      }
    };
    const decide = (answers: ResolvedAddress[]) => {
      if (answers.length === 0) return finish(notFound(hostname), "");
      // Every answer must pass, not just the one we would connect to.
      if (!answers.every((a) => allowed(a.address))) return finish(new BlockedAddressError(), "");
      const fam = options.family;
      const wanted = fam === 4 || fam === "IPv4" ? 4 : fam === 6 || fam === "IPv6" ? 6 : 0;
      const usable = wanted ? answers.filter((a) => a.family === wanted) : answers;
      if (usable.length === 0) return finish(notFound(hostname), "");
      // Pinning: net.connect uses exactly these validated addresses.
      if (options.all) return finish(null, usable);
      return finish(null, usable[0].address, usable[0].family);
    };
    let pending: Promise<ResolvedAddress[]>;
    try {
      pending = resolve(hostname);
    } catch (err) {
      return finish(err as NodeJS.ErrnoException, "");
    }
    pending.then(
      (answers) => decide(answers),
      (err: NodeJS.ErrnoException) => finish(err, ""),
    );
  };
}

function makeConnector(
  lookup: LookupFunction,
  allowed: (ip: string) => boolean,
): buildConnector.connector {
  const base = buildConnector({ lookup, timeout: NETWORK_TIMEOUT_MS });
  return (opts, callback) => {
    // undici passes IPv6 literals without brackets. net.connect does not call
    // `lookup` for IP literals, so they are checked here.
    if (isIP(opts.hostname) !== 0 && !allowed(opts.hostname)) {
      callback(new BlockedAddressError(), null);
      return;
    }
    base(opts, (err, socket) => {
      if (err) return callback(err, null);
      const remote = socket.remoteAddress;
      if (!remote || !allowed(remote)) {
        socket.destroy();
        return callback(new BlockedAddressError(), null);
      }
      callback(null, socket);
    });
  };
}

/** Test seams may only be used under a test runner; production code can never weaken the policy. */
function assertTestEnvironment(): void {
  if (process.env.NODE_ENV !== "test" && !process.env.VITEST) {
    throw new Error("safe-fetch test seams are only available in tests");
  }
}

/** Builds an undici Agent whose every connection is address-checked and pinned. */
export function createSafeDispatcher(options: SafeDispatcherOptions = {}): Dispatcher {
  if (options.resolve || options.isAllowedAddress) assertTestEnvironment();
  const allowed = options.isAllowedAddress ?? isPublicAddress;
  const lookup = makeLookup(options.resolve ?? defaultResolve, allowed);
  return new Agent({
    connect: makeConnector(lookup, allowed),
    headersTimeout: NETWORK_TIMEOUT_MS,
    bodyTimeout: NETWORK_TIMEOUT_MS,
  });
}

let dispatcherFactory: () => Dispatcher = () => createSafeDispatcher();
let cachedDispatcher: Dispatcher | undefined;

function getDispatcher(): Dispatcher {
  return (cachedDispatcher ??= dispatcherFactory());
}

/** Test seam: replace the dispatcher (null restores the default). The caller closes its own. */
export function __setDispatcherFactoryForTests(factory: (() => Dispatcher) | null): void {
  assertTestEnvironment();
  dispatcherFactory = factory ?? (() => createSafeDispatcher());
  cachedDispatcher = undefined;
}

type FetchResponse = Awaited<ReturnType<typeof undiciFetch>>;

async function discard(res: FetchResponse): Promise<void> {
  await res.body?.cancel().catch(() => {});
}

async function readCapped(res: FetchResponse, maxBytes: number): Promise<Uint8Array> {
  if (!res.body) return new Uint8Array(0);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new IngestError("URL_TOO_LARGE", "body over limit");
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

function parseContentType(header: string | null): { mime: string; charset?: string } {
  const [essence, ...params] = (header ?? "").split(";");
  let charset: string | undefined;
  for (const p of params) {
    const eq = p.indexOf("=");
    if (eq !== -1 && p.slice(0, eq).trim().toLowerCase() === "charset") {
      charset = p.slice(eq + 1).trim().replace(/^"|"$/g, "").toLowerCase();
    }
  }
  return { mime: essence.trim().toLowerCase(), charset };
}

function decode(bytes: Uint8Array, charset: string | undefined): string {
  let decoder: TextDecoder;
  try {
    decoder = new TextDecoder(charset || "utf-8");
  } catch {
    decoder = new TextDecoder("utf-8");
  }
  return decoder.decode(bytes);
}

function errorCodeOf(e: unknown): unknown {
  return typeof e === "object" && e !== null ? (e as { code?: unknown }).code : undefined;
}

const TIMEOUT_CODES = new Set([
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_HEADERS_TIMEOUT",
  "UND_ERR_BODY_TIMEOUT",
  "ETIMEDOUT",
]);
const NOT_FOUND_CODES = new Set(["ENOTFOUND", "ENODATA"]);

function toIngestError(err: unknown, signal: AbortSignal): IngestError {
  if (err instanceof IngestError) return err;
  const chain: unknown[] = [];
  for (let e: unknown = err, i = 0; e && i < 8; e = (e as { cause?: unknown }).cause, i++) {
    chain.push(e);
  }
  if (chain.some((e) => e instanceof BlockedAddressError || errorCodeOf(e) === "ERR_SSRF_BLOCKED")) {
    return new IngestError("URL_BLOCKED", "address blocked");
  }
  if (
    signal.aborted ||
    chain.some((e) => (e as Error).name === "TimeoutError" || TIMEOUT_CODES.has(String(errorCodeOf(e))))
  ) {
    return new IngestError("URL_TIMEOUT", "timed out");
  }
  if (chain.some((e) => NOT_FOUND_CODES.has(String(errorCodeOf(e))))) {
    return new IngestError("URL_INVALID", "host not found");
  }
  if (chain.some((e) => errorCodeOf(e) === "UND_ERR_RES_EXCEEDED_MAX_SIZE")) {
    return new IngestError("URL_TOO_LARGE", "body over limit");
  }
  return new IngestError("URL_HTTP_ERROR", "network error");
}

/**
 * Fetches a user-supplied http(s) URL as text under the SSRF policy.
 * Throws IngestError with a URL_* code; `detail` is for logs only.
 */
export async function safeFetchText(
  url: string,
  opts: { timeoutMs?: number; maxBytes?: number; maxRedirects?: number } = {},
): Promise<{ finalUrl: string; contentType: string; body: string }> {
  const positive = (n: number | undefined, dflt: number) =>
    typeof n === "number" && Number.isFinite(n) && n > 0 ? n : dflt;
  const timeoutMs = positive(opts.timeoutMs, DEFAULT_TIMEOUT_MS);
  const maxBytes = positive(opts.maxBytes, DEFAULT_MAX_BYTES);
  const maxRedirects =
    typeof opts.maxRedirects === "number" && Number.isFinite(opts.maxRedirects) && opts.maxRedirects >= 0
      ? opts.maxRedirects
      : DEFAULT_MAX_REDIRECTS;

  let current = assertFetchableUrl(url);
  const signal = AbortSignal.timeout(timeoutMs);
  const dispatcher = getDispatcher();

  try {
    for (let redirects = 0; ; ) {
      const res = await undiciFetch(current.href, {
        dispatcher,
        signal,
        redirect: "manual",
        credentials: "omit",
        headers: {
          "user-agent": USER_AGENT,
          accept: "text/html,application/xhtml+xml,text/plain;q=0.9",
        },
      });

      if (REDIRECT_STATUSES.has(res.status)) {
        const location = res.headers.get("location");
        await discard(res);
        if (!location) throw new IngestError("URL_HTTP_ERROR", "redirect without location");
        if (redirects >= maxRedirects) throw new IngestError("URL_INVALID", "too many redirects");
        redirects++;
        let next: string;
        try {
          next = new URL(location, current).href;
        } catch {
          throw new IngestError("URL_INVALID", "bad redirect location");
        }
        current = assertFetchableUrl(next);
        continue;
      }

      if (res.status < 200 || res.status > 299) {
        await discard(res);
        throw new IngestError("URL_HTTP_ERROR", `http ${res.status}`);
      }

      const { mime, charset } = parseContentType(res.headers.get("content-type"));
      if (!ALLOWED_CONTENT_TYPES.has(mime)) {
        await discard(res);
        throw new IngestError("URL_UNSUPPORTED_TYPE", mime.slice(0, 80) || "missing content-type");
      }

      const declared = Number(res.headers.get("content-length"));
      if (Number.isFinite(declared) && declared > maxBytes) {
        await discard(res);
        throw new IngestError("URL_TOO_LARGE", "content-length over limit");
      }

      const bytes = await readCapped(res, maxBytes);
      return { finalUrl: current.href, contentType: mime, body: decode(bytes, charset) };
    }
  } catch (err) {
    throw toIngestError(err, signal);
  }
}
