"use client";

/**
 * Session-lifetime cache for page data, keyed by API path. Pages seed their
 * state from it so revisiting a route renders the last-known data instantly
 * (no loader flash), then refresh in the background and overwrite — a
 * dependency-free stale-while-revalidate. Cleared on full page reload, which
 * also makes it per-user: a sign-out/sign-in navigates through Clerk and
 * reloads the document, so cached data never leaks across accounts.
 */
const cache = new Map<string, unknown>();

export function readCache<T>(key: string): T | undefined {
  return cache.get(key) as T | undefined;
}

export function writeCache<T>(key: string, value: T): T {
  cache.set(key, value);
  return value;
}

export function clearCache(): void {
  cache.clear();
}
