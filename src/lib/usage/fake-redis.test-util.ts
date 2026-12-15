// In-memory stand-in for the Upstash commands in UsageRedis (tests only). Values are kept as-is,
// like Upstash's automatic JSON (de)serialisation. TTLs are enforced against Date.now(), so tests
// that move the (fake) clock see keys expire exactly as Redis would.
import { vi } from "vitest";
import type { UsageRedis } from "./redis";

export type FakeRedis = UsageRedis & {
  store: Map<string, unknown>;
  /** Seconds each key was last given (EX / EXPIRE), for assertions. */
  ttl: Map<string, number>;
  /** Makes every command reject (Upstash unreachable). */
  fail: (on?: boolean) => void;
};

export function fakeRedis(): FakeRedis {
  const store = new Map<string, unknown>();
  const ttl = new Map<string, number>();
  const expiresAt = new Map<string, number>();
  let failing = false;

  /** Rejects when failing; drops every key whose TTL has run out. */
  const touch = () => {
    if (failing) throw new Error("upstash unreachable");
    const now = Date.now();
    for (const [key, at] of expiresAt) {
      if (at <= now) {
        expiresAt.delete(key);
        store.delete(key);
      }
    }
  };
  const setTtl = (key: string, seconds: number) => {
    ttl.set(key, seconds);
    expiresAt.set(key, Date.now() + seconds * 1000);
  };

  const incrby = async (key: string, by: number) => {
    touch();
    const next = Number(store.get(key) ?? 0) + by;
    store.set(key, next); // keeps an existing TTL, like INCRBY
    return next;
  };
  const expire = async (key: string, seconds: number) => {
    touch();
    if (!store.has(key)) return 0;
    setTtl(key, seconds);
    return 1;
  };

  const fake = {
    store,
    ttl,
    fail: (on = true) => {
      failing = on;
    },
    get: vi.fn(async (key: string) => {
      touch();
      return store.has(key) ? store.get(key) : null;
    }),
    mget: vi.fn(async (...args: unknown[]) => {
      touch();
      const keys = (Array.isArray(args[0]) ? args[0] : args) as string[];
      return keys.map((k) => (store.has(k) ? store.get(k) : null));
    }),
    set: vi.fn(async (key: string, value: unknown, opts?: { nx?: boolean; ex?: number }) => {
      touch();
      if (opts?.nx && store.has(key)) return null;
      store.set(key, value);
      // A plain SET clears any TTL; EX sets one.
      expiresAt.delete(key);
      ttl.delete(key);
      if (opts?.ex) setTtl(key, opts.ex);
      return "OK";
    }),
    incrby: vi.fn(incrby),
    expire: vi.fn(expire),
    /** MULTI/EXEC: the queued commands run in order, with nothing interleaved. */
    multi: vi.fn(() => {
      const queue: Array<() => Promise<unknown>> = [];
      const tx = {
        incrby: (key: string, by: number) => {
          queue.push(() => incrby(key, by));
          return tx;
        },
        expire: (key: string, seconds: number) => {
          queue.push(() => expire(key, seconds));
          return tx;
        },
        exec: async () => {
          touch();
          const out: unknown[] = [];
          for (const run of queue) out.push(await run());
          return out;
        },
      };
      return tx;
    }),
  };
  return fake as unknown as FakeRedis;
}
