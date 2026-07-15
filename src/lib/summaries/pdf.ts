import { jsPDF } from "jspdf";
import { parseSections } from "./markdown-sections";

type SummaryLike = {
  noteName?: string;
  content: string;
  updatedAt?: string;
  createdAt?: string;
  aiModel?: string;
  truncated?: boolean;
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

export function downloadSummaryPdf(summary: SummaryLike): void {
  const doc = new jsPDF({ unit: "pt", format: "a4" });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const margin = 56;
  const maxW = pageW - margin * 2;
  let y = margin;

  const ensureSpace = (needed: number) => {
    if (y + needed > pageH - margin) {
      doc.addPage();
      y = margin;
    }
  };

  const write = (
    text: string,
    { size = 11, style = "normal", color = [40, 30, 22], gap = 4, indent = 0 }: {
      size?: number;
      style?: "normal" | "bold";
      color?: [number, number, number];
      gap?: number;
      indent?: number;
    } = {}
  ) => {
    doc.setFont("helvetica", style);
    doc.setFontSize(size);
    doc.setTextColor(color[0], color[1], color[2]);
    const lines: string[] = doc.splitTextToSize(text, maxW - indent);
    for (const ln of lines) {
      ensureSpace(size + gap);
      doc.text(ln, margin + indent, y);
      y += size + gap;
    }
  };

  write(summary.noteName || "Summary", { size: 20, style: "bold", color: [28, 18, 8], gap: 8 });
  const meta = [
    `Summary generated ${formatDate(summary.updatedAt || summary.createdAt)}`,
    summary.aiModel ? `Model: ${summary.aiModel}` : null,
    summary.truncated ? "Note: source was long; covers the first part" : null,
  ]
    .filter(Boolean)
    .join("  ·  ");
  write(meta, { size: 9, color: [140, 120, 100], gap: 10 });

  ensureSpace(16);
  doc.setDrawColor(201, 164, 122);
  doc.setLineWidth(1);
  doc.line(margin, y, pageW - margin, y);
  y += 16;

  for (const section of parseSections(summary.content)) {
    if (section.heading && section.heading !== "Summary") {
      y += 6;
      write(section.heading, { size: 13, style: "bold", color: [28, 18, 8], gap: 6 });
    }
    for (const line of section.lines) {
      if (!line.trim()) {
        y += 5;
        continue;
      }
      const bullet = line.startsWith("• ");
      write(line, { size: 11, gap: 5, indent: bullet ? 14 : 0 });
    }
    y += 4;
  }

  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(160, 145, 125);
    doc.text(`Studify  ·  ${p} / ${pages}`, pageW - margin, pageH - 24, { align: "right" });
  }

  doc.save(`${baseFileName(summary.noteName)}-summary.pdf`);
}
