import { describe, it, expect } from "vitest";
import { buildSummaryCsvRows } from "./csv";

describe("buildSummaryCsvRows", () => {
  it("builds metadata rows plus one row per section, escaping embedded quotes", () => {
    const rows = buildSummaryCsvRows({
      noteName: 'My "Big" Lecture',
      content: "## Overview\nAn overview line.",
      updatedAt: "2026-01-01T00:00:00.000Z",
      aiModel: "llama-3.3-70b-versatile",
    });
    expect(rows[0]).toEqual(["Section", "Content"]);
    expect(rows.some((r) => r[0] === "File" && r[1] === 'My "Big" Lecture')).toBe(true);
    expect(rows.some((r) => r[0] === "Overview" && r[1] === "An overview line.")).toBe(true);
  });
});
