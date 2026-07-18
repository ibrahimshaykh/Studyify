import { describe, it, expect, beforeEach } from "vitest";
import { readCache, writeCache, clearCache } from "./client-cache";

describe("client-cache", () => {
  beforeEach(() => clearCache());

  it("returns undefined for a key that was never written", () => {
    expect(readCache("api:/api/notes")).toBeUndefined();
  });

  it("round-trips a written value and returns it from writeCache too", () => {
    const notes = [{ _id: "1", title: "a" }];
    expect(writeCache("api:/api/notes", notes)).toBe(notes);
    expect(readCache("api:/api/notes")).toBe(notes);
  });

  it("clearCache empties everything", () => {
    writeCache("a", 1);
    writeCache("b", 2);
    clearCache();
    expect(readCache("a")).toBeUndefined();
    expect(readCache("b")).toBeUndefined();
  });
});
