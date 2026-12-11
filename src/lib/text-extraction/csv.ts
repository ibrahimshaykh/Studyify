import Papa from "papaparse";
import { IngestError } from "@/lib/rag/errors";
import type { Segment } from "@/lib/rag/types";
import { normalizeText } from "./normalize";

export type CsvOptions = { maxRows?: number; maxCols?: number; targetChars?: number };

function rowLabel(start: number, end: number): string {
  return start === end ? `Row ${start}` : `Rows ${start}–${end}`;
}

export async function extractCsvSegments(
  buffer: Buffer,
  opts: CsvOptions = {},
): Promise<{ segments: Segment[]; truncated: boolean }> {
  const { maxRows = 50_000, maxCols = 200, targetChars = 900 } = opts;
  const text = buffer.toString("utf8").replace(/^﻿/, "");

  const seen = new Set<string>();
  const parsed = Papa.parse<Record<string, string>>(text, {
    header: true,
    skipEmptyLines: "greedy",
    transformHeader: (h, i) => {
      let name = normalizeText(h);
      if (!name || seen.has(name)) name = `Column ${i + 1}`;
      seen.add(name);
      return name;
    },
  });

  const fields = parsed.meta.fields ?? [];
  if (fields.length === 0 || fields.length > maxCols) {
    throw new IngestError("UNSUPPORTED_FILE", "csv header missing or too many columns");
  }

  const truncated = parsed.data.length > maxRows;
  const lines: { n: number; text: string }[] = [];
  parsed.data.slice(0, maxRows).forEach((row, i) => {
    const parts: string[] = [];
    for (const f of fields) {
      const v = normalizeText(String(row[f] ?? ""));
      if (v) parts.push(`${f}: ${v}`);
    }
    if (parts.length) lines.push({ n: i + 1, text: parts.join("; ") });
  });
  if (lines.length === 0) throw new IngestError("EMPTY_CONTENT", "csv has no data rows");

  const segments: Segment[] = [];
  let group: typeof lines = [];
  let len = 0;
  const flush = () => {
    if (!group.length) return;
    const start = group[0].n;
    const end = group[group.length - 1].n;
    segments.push({
      text: group.map((l) => l.text).join("\n"),
      loc: { kind: "rows", start, end, label: rowLabel(start, end) },
    });
    group = [];
    len = 0;
  };
  for (const line of lines) {
    const add = line.text.length + (group.length ? 1 : 0);
    if (group.length && len + add > targetChars) flush();
    group.push(line);
    len += line.text.length + (group.length > 1 ? 1 : 0);
  }
  flush();
  return { segments, truncated };
}
