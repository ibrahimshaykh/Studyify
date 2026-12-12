import { describe, it, expect } from "vitest";
import { extractCsvSegments } from "./csv";

const buf = (s: string) => Buffer.from(s, "utf8");

describe("extractCsvSegments", () => {
  it("serializes rows as header-aware text", async () => {
    const { segments, truncated } = await extractCsvSegments(buf("Name,Age\nAda,36\n"));
    expect(truncated).toBe(false);
    expect(segments).toHaveLength(1);
    expect(segments[0].text).toBe("Name: Ada; Age: 36");
    expect(segments[0].loc).toEqual({ kind: "rows", start: 1, end: 1, label: "Row 1" });
  });

  it("handles quoted commas and newlines", async () => {
    const { segments } = await extractCsvSegments(buf('Name,Note\n"Lovelace, Ada","line1\nline2"\n'));
    expect(segments[0].text).toBe("Name: Lovelace, Ada; Note: line1\nline2");
  });

  it("skips empty cells", async () => {
    const { segments } = await extractCsvSegments(buf("A,B,C\n1,,3\n"));
    expect(segments[0].text).toBe("A: 1; C: 3");
  });

  it("names duplicate and blank headers Column N", async () => {
    const { segments } = await extractCsvSegments(buf("x,,x\n1,2,3\n"));
    expect(segments[0].text).toBe("x: 1; Column 2: 2; Column 3: 3");
  });

  it("strips a BOM", async () => {
    const { segments } = await extractCsvSegments(buf("﻿Name,Age\nAda,36\n"));
    expect(segments[0].text).toBe("Name: Ada; Age: 36");
  });

  it("groups rows up to targetChars with 1-based en-dash labels", async () => {
    const rows = Array.from({ length: 30 }, (_, i) => `v${i + 1}`).join("\n");
    const { segments } = await extractCsvSegments(buf(`k\n${rows}\n`), { targetChars: 60 });
    expect(segments.length).toBeGreaterThan(1);
    expect(segments[0].loc.start).toBe(1);
    expect(segments[0].loc.label).toBe(`Rows 1–${segments[0].loc.end}`);
    expect(segments[1].loc.start).toBe(segments[0].loc.end! + 1);
    for (const s of segments) expect(s.text.length).toBeLessThanOrEqual(60);
    expect(segments[segments.length - 1].loc.end).toBe(30);
  });

  it("keeps an oversized row as its own unsplit segment", async () => {
    const big = "x".repeat(2000);
    const { segments } = await extractCsvSegments(buf(`k\na\n${big}\nb\n`));
    expect(segments).toHaveLength(3);
    expect(segments[1].text).toBe(`k: ${big}`);
    expect(segments[1].loc.label).toBe("Row 2");
  });

  it("truncates at maxRows", async () => {
    const { segments, truncated } = await extractCsvSegments(buf("k\n1\n2\n3\n4\n"), { maxRows: 2 });
    expect(truncated).toBe(true);
    expect(segments[segments.length - 1].loc.end).toBe(2);
  });

  it("preserves Urdu text", async () => {
    const { segments } = await extractCsvSegments(buf("نام,عمر\nاحمد,٣٦\n"));
    expect(segments[0].text).toBe("نام: احمد; عمر: ٣٦");
  });

  it("throws EMPTY_CONTENT with no data rows", async () => {
    await expect(extractCsvSegments(buf("Name,Age\n"))).rejects.toMatchObject({ code: "EMPTY_CONTENT" });
    await expect(extractCsvSegments(buf("Name,Age\n,\n"))).rejects.toMatchObject({ code: "EMPTY_CONTENT" });
  });

  it("throws UNSUPPORTED_FILE for empty input or too many columns", async () => {
    await expect(extractCsvSegments(buf(""))).rejects.toMatchObject({ code: "UNSUPPORTED_FILE" });
    await expect(extractCsvSegments(buf("a,b,c\n1,2,3\n"), { maxCols: 2 })).rejects.toMatchObject({ code: "UNSUPPORTED_FILE" });
  });
});
