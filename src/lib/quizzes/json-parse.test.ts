import { describe, it, expect } from "vitest";
import { parseJsonArray, extractJsonObjects } from "./json-parse";

describe("parseJsonArray", () => {
  it("returns an empty array for empty/null input", () => {
    expect(parseJsonArray("")).toEqual([]);
    expect(parseJsonArray(null as unknown as string)).toEqual([]);
  });

  it("parses a clean JSON array", () => {
    const raw = '[{"question":"a"},{"question":"b"}]';
    expect(parseJsonArray(raw)).toEqual([{ question: "a" }, { question: "b" }]);
  });

  it("parses a JSON object with a 'questions' array (the requested shape)", () => {
    const raw = '{"questions":[{"question":"a"},{"question":"b"}]}';
    expect(parseJsonArray(raw)).toEqual([{ question: "a" }, { question: "b" }]);
  });

  it("strips markdown code fences before parsing", () => {
    const raw = '```json\n{"questions":[{"question":"a"}]}\n```';
    expect(parseJsonArray(raw)).toEqual([{ question: "a" }]);
  });

  it("strips a bare code fence with no language tag", () => {
    const raw = '```\n[{"question":"a"}]\n```';
    expect(parseJsonArray(raw)).toEqual([{ question: "a" }]);
  });

  it("extracts a JSON array embedded in surrounding prose", () => {
    const raw = 'Here are your questions:\n[{"question":"a"},{"question":"b"}]\nHope that helps!';
    expect(parseJsonArray(raw)).toEqual([{ question: "a" }, { question: "b" }]);
  });

  it("falls back to extracting individual {...} objects when the outer structure is broken", () => {
    // Truncated mid-array — no valid top-level parse, but the objects present are valid.
    const raw = '{"questions": [{"question":"a"},{"question":"b"},{"quest';
    expect(parseJsonArray(raw)).toEqual([{ question: "a" }, { question: "b" }]);
  });

  it("recovers valid objects even when some are malformed", () => {
    const raw = '[{"question":"a"}, {broken, {"question":"c"}]';
    // The {broken segment isn't valid JSON on its own; the object-scanner should
    // still recover the two well-formed objects around it.
    const result = parseJsonArray(raw);
    expect(result).toContainEqual({ question: "a" });
    expect(result).toContainEqual({ question: "c" });
  });

  it("returns an empty array for completely unparseable garbage", () => {
    expect(parseJsonArray("not json at all, just prose.")).toEqual([]);
  });

  it("handles nested objects within questions (e.g. options as objects) without breaking depth tracking", () => {
    const raw = '[{"question":"a","meta":{"nested":true}},{"question":"b"}]';
    expect(parseJsonArray(raw)).toEqual([
      { question: "a", meta: { nested: true } },
      { question: "b" },
    ]);
  });
});

describe("extractJsonObjects", () => {
  it("returns an empty array when there are no balanced objects", () => {
    expect(extractJsonObjects("no objects here")).toEqual([]);
  });

  it("extracts multiple top-level balanced objects from a string", () => {
    const s = 'prefix {"a":1} middle {"b":2} suffix';
    expect(extractJsonObjects(s)).toEqual([{ a: 1 }, { b: 2 }]);
  });

  it("correctly tracks brace depth inside string values containing braces", () => {
    const s = '{"question":"what is { } used for?"}';
    expect(extractJsonObjects(s)).toEqual([{ question: "what is { } used for?" }]);
  });

  it("correctly handles escaped quotes inside strings", () => {
    const s = '{"question":"she said \\"hello\\""}';
    expect(extractJsonObjects(s)).toEqual([{ question: 'she said "hello"' }]);
  });

  it("skips an unbalanced/truncated trailing object", () => {
    const s = '{"a":1} {"b": incomplete';
    expect(extractJsonObjects(s)).toEqual([{ a: 1 }]);
  });

  it("skips an object that parses as invalid JSON but keeps valid ones around it", () => {
    const s = '{"a":1} {not valid json} {"b":2}';
    expect(extractJsonObjects(s)).toEqual([{ a: 1 }, { b: 2 }]);
  });
});
