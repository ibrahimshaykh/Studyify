import "@testing-library/jest-dom/vitest";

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
