// In-memory stand-in for the Upstash commands in UsageRedis (tests only). Values are kept as-is,
// like Upstash's automatic JSON (de)serialisation; TTLs are recorded, not enforced.
import { vi } from "vitest";
import type { UsageRedis } from "./redis";

export type FakeRedis = UsageRedis & {
  store: Map<string, unknown>;
  ttl: Map<string, number>;
  /** Makes every command reject (Upstash unreachable). */
  fail: (on?: boolean) => void;
};

export function fakeRedis(): FakeRedis {
  const store = new Map<string, unknown>();
  const ttl = new Map<string, number>();
  let failing = false;
  const guard = () => {
    if (failing) throw new Error("upstash unreachable");
  };
  const fake = {
    store,
    ttl,
    fail: (on = true) => {
      failing = on;
    },
    get: vi.fn(async (key: string) => {
      guard();
      return store.has(key) ? store.get(key) : null;
    }),
    mget: vi.fn(async (...args: unknown[]) => {
      guard();
      const keys = (Array.isArray(args[0]) ? args[0] : args) as string[];
      return keys.map((k) => (store.has(k) ? store.get(k) : null));
    }),
    set: vi.fn(async (key: string, value: unknown, opts?: { nx?: boolean; ex?: number }) => {
      guard();
      if (opts?.nx && store.has(key)) return null;
      store.set(key, value);
      if (opts?.ex) ttl.set(key, opts.ex);
      return "OK";
    }),
    incrby: vi.fn(async (key: string, by: number) => {
      guard();
      const next = Number(store.get(key) ?? 0) + by;
      store.set(key, next);
      return next;
    }),
    expire: vi.fn(async (key: string, seconds: number) => {
      guard();
      if (!store.has(key)) return 0;
      ttl.set(key, seconds);
      return 1;
    }),
  };
  return fake as unknown as FakeRedis;
}
