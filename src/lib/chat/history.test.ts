import { describe, it, expect, vi, afterEach } from "vitest";
import { trimHistory } from "./history";
import { textOf, type StudyifyUIMessage } from "./ui-message";

const user = (id: string, text: string): StudyifyUIMessage => ({ id, role: "user", parts: [{ type: "text", text }] });
const bot = (id: string, text: string): StudyifyUIMessage => ({
  id,
  role: "assistant",
  parts: [{ type: "data-citations", data: [] }, { type: "text", text }],
});

describe("trimHistory", () => {
  it("returns the history unchanged when under budget", () => {
    const history = [user("u1", "a".repeat(10)), bot("a1", "b".repeat(10))];
    expect(trimHistory(history, 100)).toEqual(history);
  });

  it("drops the oldest messages first, keeping user/assistant pairs together", () => {
    const history = [
      user("u1", "x".repeat(30)),
      bot("a1", "x".repeat(30)),
      user("u2", "x".repeat(30)),
      bot("a2", "x".repeat(30)),
    ];
    // 100 fits a2, u2, a1 (90) but not u1 -> a1 would lead, so it goes too.
    expect(trimHistory(history, 100).map((m) => m.id)).toEqual(["u2", "a2"]);
    expect(trimHistory(history, 120).map((m) => m.id)).toEqual(["u1", "a1", "u2", "a2"]);
  });

  it("never leaves a leading assistant message", () => {
    const history = [bot("a0", "orphan"), user("u1", "q"), bot("a1", "r")];
    expect(trimHistory(history, 1000).map((m) => m.id)).toEqual(["u1", "a1"]);
  });

  it("truncates a single oversized message from its start, keeping the most recent text", () => {
    const text = "OLD".repeat(10) + "NEWEST-END";
    const [only] = trimHistory([user("u1", text)], 20);
    expect(textOf(only)).toBe(text.slice(-20));
    expect(textOf(only).endsWith("NEWEST-END")).toBe(true);
    expect(only.id).toBe("u1");
  });

  it("truncates across several text parts and does not mutate its input", () => {
    const multi: StudyifyUIMessage = {
      id: "u1",
      role: "user",
      parts: [
        { type: "text", text: "AAAA" },
        { type: "text", text: "BBBB" },
      ],
    };
    const copy = structuredClone(multi);
    const [only] = trimHistory([multi], 6);
    expect(textOf(only)).toBe("AABBBB");
    expect(multi).toEqual(copy);
  });

  it("drops everything when the only message that fits would be a leading assistant", () => {
    expect(trimHistory([user("u1", "x".repeat(50)), bot("a1", "y".repeat(50))], 60)).toEqual([]);
    expect(trimHistory([user("u9", "q"), bot("a9", "z".repeat(80))], 60)).toEqual([]);
  });

  it("returns [] for empty history", () => {
    expect(trimHistory([], 10)).toEqual([]);
  });
});

describe("trimHistory default budget", () => {
  afterEach(() => vi.unstubAllEnvs());
  const long = () => [user("u1", "x".repeat(5000)), bot("a1", "x".repeat(5000)), user("u2", "y".repeat(3000)), bot("a2", "y".repeat(3000))];

  it("defaults to 8000 chars", () => {
    const kept = trimHistory(long());
    expect(kept.map((m) => m.id)).toEqual(["u2", "a2"]);
  });
  it("RAG_HISTORY_CHARS overrides the default", () => {
    vi.stubEnv("RAG_HISTORY_CHARS", "32000");
    expect(trimHistory(long())).toHaveLength(4);
  });
  it("ignores an invalid RAG_HISTORY_CHARS", () => {
    vi.stubEnv("RAG_HISTORY_CHARS", "nope");
    expect(trimHistory(long()).map((m) => m.id)).toEqual(["u2", "a2"]);
  });
});
