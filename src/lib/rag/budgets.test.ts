import { describe, it, expect, vi, afterEach } from "vitest";
import { topK, contextChars, historyChars } from "./budgets";

afterEach(() => vi.unstubAllEnvs());

describe("budgets", () => {
  it("has free-tier defaults", () => {
    expect([contextChars(), historyChars(), topK()]).toEqual([12000, 8000, 5]);
  });
  it("honours positive-integer env overrides", () => {
    vi.stubEnv("RAG_TOP_K", "8");
    vi.stubEnv("RAG_CONTEXT_CHARS", "30000");
    vi.stubEnv("RAG_HISTORY_CHARS", "16000");
    expect([contextChars(), historyChars(), topK()]).toEqual([30000, 16000, 8]);
  });
  it("falls back on invalid values", () => {
    for (const v of ["0", "-1", "2.5", "abc", "1e3", ""]) {
      vi.stubEnv("RAG_TOP_K", v);
      expect(topK()).toBe(5);
    }
  });
});
