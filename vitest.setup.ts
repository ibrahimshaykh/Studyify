import "@testing-library/jest-dom/vitest";
import { afterEach } from "vitest";
import { cleanup } from "@testing-library/react";

// `globals: false` in vitest.config.ts means testing-library's own
// auto-cleanup (which checks for a global `afterEach`) never registers.
// Register it explicitly so component tests don't leak DOM nodes between
// `it` blocks within the same file.
afterEach(() => {
  cleanup();
});

// jsdom does not implement matchMedia; next-themes calls it on mount to
// resolve the "system" theme preference. Polyfill with a minimal stub.
if (typeof window !== "undefined" && !window.matchMedia) {
  window.matchMedia = (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  }) as unknown as MediaQueryList;
}
