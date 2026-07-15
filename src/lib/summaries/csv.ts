import { parseSections } from "./markdown-sections";

type SummaryLike = {
  noteName?: string;
  content: string;
  updatedAt?: string;
  createdAt?: string;
  aiModel?: string;
};

function formatDate(iso?: string): string {
  const d = iso ? new Date(iso) : new Date();
  return d.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function baseFileName(name = "summary"): string {
  return (
    name
      .replace(/\.[^.]+$/, "")
      .replace(/[^\w\d-]+/g, "_")
      .replace(/_+/g, "_")
      .replace(/^_|_$/g, "")
      .slice(0, 60) || "summary"
  );
}

export function buildSummaryCsvRows(summary: SummaryLike): string[][] {
  const rows: string[][] = [
    ["Section", "Content"],
    ["File", summary.noteName || ""],
    ["Generated", formatDate(summary.updatedAt || summary.createdAt)],
    ["Model", summary.aiModel || "—"],
  ];

  for (const section of parseSections(summary.content)) {
    const body = section.lines.join("\n").trim();
    if (body) rows.push([section.heading, body]);
  }

  return rows;
}

function csvCell(value: string): string {
  return `"${value.replace(/"/g, '""')}"`;
}

export function downloadSummaryCsv(summary: SummaryLike): void {
  const rows = buildSummaryCsvRows(summary);
  const csv = rows.map((r) => r.map(csvCell).join(",")).join("\r\n");
  // BOM so Excel reads UTF-8 correctly.
  const blob = new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${baseFileName(summary.noteName)}-summary.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
