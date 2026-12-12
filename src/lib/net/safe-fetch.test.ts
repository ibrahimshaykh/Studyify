// @vitest-environment node
import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import http from "node:http";
import zlib from "node:zlib";
import type { AddressInfo } from "node:net";
import { request as undiciRequest, type Dispatcher } from "undici";
import {
  safeFetchText,
  createSafeDispatcher,
  makeLookup,
  __setDispatcherFactoryForTests,
  type Resolver,
} from "./safe-fetch";
import { isPublicAddress } from "./ip-policy";
import { IngestError } from "@/lib/rag/errors";

async function codeOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (err) {
    if (err instanceof IngestError) return err.code;
    throw err;
  }
  throw new Error("expected the promise to reject");
}

// Fake DNS: no test ever touches a real resolver or the internet.
function fakeResolver(table: Record<string, string[]>): Resolver {
  return async (hostname) => {
    const ips = table[hostname];
    if (!ips) {
      throw Object.assign(new Error(`getaddrinfo ENOTFOUND ${hostname}`), { code: "ENOTFOUND" });
    }
    return ips.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));
  };
}

let dispatcher: Dispatcher | undefined;
function useDispatcher(d: Dispatcher) {
  dispatcher = d;
  __setDispatcherFactoryForTests(() => d);
}

afterEach(async () => {
  __setDispatcherFactoryForTests(null);
  await dispatcher?.close().catch(() => {});
  dispatcher = undefined;
});

describe("safeFetchText - DNS policy (no sockets)", () => {
  it("blocks a hostname that resolves to a private address", async () => {
    useDispatcher(createSafeDispatcher({ resolve: fakeResolver({ "internal.example.com": ["10.0.0.5"] }) }));
    expect(await codeOf(safeFetchText("http://internal.example.com/"))).toBe("URL_BLOCKED");
  });

  it("blocks when ANY resolved address is non-public (mixed A records)", async () => {
    useDispatcher(
      createSafeDispatcher({ resolve: fakeResolver({ "mixed.example.com": ["1.1.1.1", "169.254.169.254"] }) }),
    );
    expect(await codeOf(safeFetchText("https://mixed.example.com/"))).toBe("URL_BLOCKED");
  });

  it("blocks an AAAA answer that maps to loopback", async () => {
    useDispatcher(createSafeDispatcher({ resolve: fakeResolver({ "v6.example.com": ["::ffff:127.0.0.1"] }) }));
    expect(await codeOf(safeFetchText("http://v6.example.com/"))).toBe("URL_BLOCKED");
  });

  it("maps an unknown domain to URL_INVALID", async () => {
    useDispatcher(createSafeDispatcher({ resolve: fakeResolver({}) }));
    expect(await codeOf(safeFetchText("http://nope.example.com/"))).toBe("URL_INVALID");
  });

  it("rejects syntactically blocked URLs before any network work", async () => {
    useDispatcher(createSafeDispatcher({ resolve: fakeResolver({}) }));
    expect(await codeOf(safeFetchText("http://127.0.0.1/"))).toBe("URL_BLOCKED");
    expect(await codeOf(safeFetchText("file:///etc/passwd"))).toBe("URL_INVALID");
  });

  it("the dispatcher itself refuses non-public IP-literal origins (defence in depth)", async () => {
    const d = createSafeDispatcher({ resolve: fakeResolver({}) });
    dispatcher = d;
    await expect(
      undiciRequest("http://169.254.169.254/latest/meta-data/", { dispatcher: d }),
    ).rejects.toMatchObject({ code: "ERR_SSRF_BLOCKED" });
    await expect(undiciRequest("http://[::1]/", { dispatcher: d })).rejects.toMatchObject({
      code: "ERR_SSRF_BLOCKED",
    });
  });
});

describe("safeFetchText - live local server", () => {
  let server: http.Server;
  let port = 0;
  const seen: http.IncomingHttpHeaders[] = [];

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      seen.push(req.headers);
      const url = new URL(req.url ?? "/", "http://fixture.test");
      const p = url.pathname;
      if (p === "/ok") {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8", "set-cookie": "sid=1" });
        res.end("<p>caf\u00e9 \u2014 ok</p>");
      } else if (p === "/latin1") {
        res.writeHead(200, { "content-type": "Text/Plain; Charset=ISO-8859-1" });
        res.end(Buffer.from([0x63, 0x61, 0x66, 0xe9]));
      } else if (p === "/xhtml") {
        res.writeHead(200, { "content-type": "application/xhtml+xml" });
        res.end("<html/>");
      } else if (p === "/bogus-charset") {
        res.writeHead(200, { "content-type": "text/plain; charset=x-made-up" });
        res.end("plain");
      } else if (p === "/to-metadata-ip") {
        res.writeHead(302, { location: "http://169.254.169.254/" });
        res.end();
      } else if (p === "/to-metadata-host") {
        res.writeHead(302, { location: "http://metadata.test/" });
        res.end();
      } else if (p === "/to-port") {
        res.writeHead(301, { location: "http://fixture.test:8080/ok" });
        res.end();
      } else if (p.startsWith("/hop/")) {
        const n = Number(p.slice(5));
        if (n === 0) {
          res.writeHead(200, { "content-type": "text/plain" });
          res.end("landed");
        } else {
          res.writeHead(302, { location: `/hop/${n - 1}`, "set-cookie": "hop=1" });
          res.end();
        }
      } else if (p === "/big") {
        res.writeHead(200, { "content-type": "text/plain", "content-length": "2000" });
        res.end("x".repeat(2000));
      } else if (p === "/big-chunked") {
        res.writeHead(200, { "content-type": "text/plain" });
        for (let i = 0; i < 20; i++) res.write("y".repeat(100));
        res.end();
      } else if (p === "/gzip-bomb") {
        // 200 KB decoded, a few hundred bytes on the wire
        res.writeHead(200, { "content-type": "text/plain", "content-encoding": "gzip" });
        res.end(zlib.gzipSync("z".repeat(200_000)));
      } else if (p === "/pdf") {
        res.writeHead(200, { "content-type": "application/pdf" });
        res.end("%PDF-1.4");
      } else if (p === "/no-type") {
        res.writeHead(200);
        res.end("??");
      } else if (p === "/missing") {
        res.writeHead(404, { "content-type": "text/html" });
        res.end("not found");
      } else if (p === "/slow-headers") {
        // never responds within the test's timeout
      } else if (p === "/slow-body") {
        res.writeHead(200, { "content-type": "text/plain" });
        res.write("start");
        // body never finishes
      } else {
        res.writeHead(500);
        res.end();
      }
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    port = (server.address() as AddressInfo).port;
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  // The production pipeline (resolver -> lookup policy -> connector -> post-connect
  // check) runs unchanged; tests only (a) widen the address policy to allow the
  // 127.0.0.1 fixture server and (b) rewrite the default port to the fixture's port.
  function useLiveDispatcher() {
    const base = createSafeDispatcher({
      resolve: fakeResolver({ "fixture.test": ["127.0.0.1"], "metadata.test": ["169.254.169.254"] }),
      isAllowedAddress: (ip) => ip === "127.0.0.1" || isPublicAddress(ip),
    });
    const toFixturePort: Dispatcher.DispatcherComposeInterceptor = (dispatch) => (opts, handler) => {
      const origin = new URL(String(opts.origin));
      origin.port = String(port);
      return dispatch({ ...opts, origin: origin.origin }, handler);
    };
    dispatcher = base;
    __setDispatcherFactoryForTests(() => base.compose(toFixturePort));
  }

  it("re-checks the connected socket's remote address before sending the request", async () => {
    // The policy passes the DNS answer once, then rejects: simulates a socket that
    // ended up somewhere other than the validated answer.
    let calls = 0;
    const before = seen.length;
    const base = createSafeDispatcher({
      resolve: fakeResolver({ "fixture.test": ["127.0.0.1"] }),
      isAllowedAddress: () => ++calls === 1,
    });
    dispatcher = base;
    __setDispatcherFactoryForTests(() =>
      base.compose((dispatch) => (opts, handler) => {
        const origin = new URL(String(opts.origin));
        origin.port = String(port);
        return dispatch({ ...opts, origin: origin.origin }, handler);
      }),
    );
    expect(await codeOf(safeFetchText("http://fixture.test/ok"))).toBe("URL_BLOCKED");
    expect(calls).toBe(2);
    expect(seen.length).toBe(before); // no HTTP request reached the server
  });

  it("fetches text/html, decodes UTF-8, sends the bot UA and no cookies", async () => {
    useLiveDispatcher();
    const res = await safeFetchText("http://fixture.test/ok");
    expect(res).toEqual({
      finalUrl: "http://fixture.test/ok",
      contentType: "text/html",
      body: "<p>caf\u00e9 \u2014 ok</p>",
    });
    const headers = seen.at(-1)!;
    expect(headers["user-agent"]).toBe("StudyifyBot/1.0");
    expect(headers.cookie).toBeUndefined();
  });

  it("decodes using the Content-Type charset", async () => {
    useLiveDispatcher();
    const res = await safeFetchText("http://fixture.test/latin1");
    expect(res.contentType).toBe("text/plain");
    expect(res.body).toBe("caf\u00e9");
  });

  it("falls back to UTF-8 for unknown charsets", async () => {
    useLiveDispatcher();
    expect((await safeFetchText("http://fixture.test/bogus-charset")).body).toBe("plain");
  });

  it("accepts application/xhtml+xml", async () => {
    useLiveDispatcher();
    expect((await safeFetchText("http://fixture.test/xhtml")).contentType).toBe("application/xhtml+xml");
  });

  it("blocks a redirect to a link-local IP literal", async () => {
    useLiveDispatcher();
    expect(await codeOf(safeFetchText("http://fixture.test/to-metadata-ip"))).toBe("URL_BLOCKED");
  });

  it("blocks a redirect to a hostname that resolves to a link-local address", async () => {
    useLiveDispatcher();
    expect(await codeOf(safeFetchText("http://fixture.test/to-metadata-host"))).toBe("URL_BLOCKED");
  });

  it("blocks a redirect to a non-default port", async () => {
    useLiveDispatcher();
    expect(await codeOf(safeFetchText("http://fixture.test/to-port"))).toBe("URL_BLOCKED");
  });

  it("follows up to 3 redirects and never forwards cookies", async () => {
    useLiveDispatcher();
    const before = seen.length;
    const res = await safeFetchText("http://fixture.test/hop/3");
    expect(res.finalUrl).toBe("http://fixture.test/hop/0");
    expect(res.body).toBe("landed");
    expect(seen.slice(before).every((h) => h.cookie === undefined)).toBe(true);
  });

  it("rejects a 4th redirect as too many redirects", async () => {
    useLiveDispatcher();
    const p = safeFetchText("http://fixture.test/hop/4");
    await expect(p).rejects.toMatchObject({ code: "URL_INVALID" });
    await expect(p).rejects.toThrow(/too many redirects/);
  });

  it("honours a custom maxRedirects", async () => {
    useLiveDispatcher();
    expect(await codeOf(safeFetchText("http://fixture.test/hop/1", { maxRedirects: 0 }))).toBe(
      "URL_INVALID",
    );
  });

  it("rejects a body over maxBytes (Content-Length)", async () => {
    useLiveDispatcher();
    expect(await codeOf(safeFetchText("http://fixture.test/big", { maxBytes: 1000 }))).toBe(
      "URL_TOO_LARGE",
    );
  });

  it("rejects a streamed body once it exceeds maxBytes (no Content-Length)", async () => {
    useLiveDispatcher();
    expect(await codeOf(safeFetchText("http://fixture.test/big-chunked", { maxBytes: 1000 }))).toBe(
      "URL_TOO_LARGE",
    );
  });

  it("allows a body exactly at maxBytes", async () => {
    useLiveDispatcher();
    expect((await safeFetchText("http://fixture.test/big", { maxBytes: 2000 })).body).toHaveLength(2000);
  });

  it("rejects a gzip body whose DECODED size exceeds maxBytes", async () => {
    useLiveDispatcher();
    expect(await codeOf(safeFetchText("http://fixture.test/gzip-bomb", { maxBytes: 10_000 }))).toBe(
      "URL_TOO_LARGE",
    );
  });

  it.each([
    ["NaN", Number.NaN],
    ["0", 0],
    ["negative", -5],
    ["Infinity", Number.POSITIVE_INFINITY],
  ])("falls back to the default maxBytes for %s", async (_label, bad) => {
    useLiveDispatcher();
    // A bad limit must not reject (NaN/0/negative) nor disable the cap; default 5 MB fits 2000 bytes.
    expect((await safeFetchText("http://fixture.test/big", { maxBytes: bad })).body).toHaveLength(2000);
  });

  it("falls back to the default timeout for non-positive timeoutMs", async () => {
    useLiveDispatcher();
    expect((await safeFetchText("http://fixture.test/ok", { timeoutMs: 0 })).contentType).toBe("text/html");
    expect((await safeFetchText("http://fixture.test/ok", { timeoutMs: Number.NaN })).contentType).toBe("text/html");
  });

  it("falls back to the default maxRedirects when negative", async () => {
    useLiveDispatcher();
    expect((await safeFetchText("http://fixture.test/hop/3", { maxRedirects: -1 })).body).toBe("landed");
  });

  it("rejects application/pdf", async () => {
    useLiveDispatcher();
    expect(await codeOf(safeFetchText("http://fixture.test/pdf"))).toBe("URL_UNSUPPORTED_TYPE");
  });

  it("rejects a response with no Content-Type", async () => {
    useLiveDispatcher();
    expect(await codeOf(safeFetchText("http://fixture.test/no-type"))).toBe("URL_UNSUPPORTED_TYPE");
  });

  it("maps 404 to URL_HTTP_ERROR", async () => {
    useLiveDispatcher();
    expect(await codeOf(safeFetchText("http://fixture.test/missing"))).toBe("URL_HTTP_ERROR");
  });

  it("times out a server that never sends headers", async () => {
    useLiveDispatcher();
    expect(await codeOf(safeFetchText("http://fixture.test/slow-headers", { timeoutMs: 300 }))).toBe(
      "URL_TIMEOUT",
    );
  });

  it("times out a body that never finishes", async () => {
    useLiveDispatcher();
    expect(await codeOf(safeFetchText("http://fixture.test/slow-body", { timeoutMs: 300 }))).toBe(
      "URL_TIMEOUT",
    );
  });
});

describe("safe-fetch hardening", () => {
  it("a throwing lookup callback is invoked once and never becomes an unhandled rejection", async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (e: unknown) => unhandled.push(e);
    process.on("unhandledRejection", onUnhandled);
    try {
      const lookup = makeLookup(fakeResolver({ "h.example.com": ["1.1.1.1"] }), isPublicAddress);
      let calls = 0;
      lookup("h.example.com", { all: true }, () => {
        calls++;
        throw new Error("callback blew up");
      });
      await new Promise((r) => setTimeout(r, 50));
      expect(calls).toBe(1);
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });

  it("refuses the test seams outside a test environment", async () => {
    const savedEnv = process.env.NODE_ENV;
    const savedVitest = process.env.VITEST;
    try {
      (process.env as Record<string, string | undefined>).NODE_ENV = "production";
      delete process.env.VITEST;
      expect(() => __setDispatcherFactoryForTests(null)).toThrow(/only available in tests/);
      expect(() => createSafeDispatcher({ isAllowedAddress: () => true })).toThrow(/only available in tests/);
      expect(() => createSafeDispatcher()).not.toThrow();
    } finally {
      (process.env as Record<string, string | undefined>).NODE_ENV = savedEnv;
      process.env.VITEST = savedVitest;
    }
  });
});
