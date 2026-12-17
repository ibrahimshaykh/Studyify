/**
 * Builds the small upload fixtures for the e2e run into e2e/.generated/ (gitignored).
 * PDF, PPTX and CSV reuse the Task 21 eval fixtures in tests/fixtures/rag/; the DOCX, TXT and PNG
 * content is original and lives in ./content.ts. Kept tiny on purpose (free-tier embedding budget).
 */
import fs from "node:fs";
import path from "node:path";
import AdmZip from "adm-zip";
import { jsPDF } from "jspdf";
import { createCanvas } from "@napi-rs/canvas";
import { DOCX_PARAGRAPHS, PNG_LINES, TXT_CONTENT } from "./content";
import { FIXTURE_FILES, GENERATED_DIR } from "../paths";

const RAG_FIXTURES = path.resolve(__dirname, "../../tests/fixtures/rag");

const escapeXml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function buildPdf(pages: string[]): Buffer {
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  pages.forEach((page, i) => {
    if (i > 0) doc.addPage();
    doc.setFontSize(11);
    doc.text(doc.splitTextToSize(page, 180) as string[], 15, 20);
  });
  return Buffer.from(doc.output("arraybuffer"));
}

/** Only what the real extractor reads: ppt/slides/slideN.xml with <a:p>/<a:t> runs (as in scripts/rag-eval.ts). */
function buildPptx(slides: { title: string; bullets: string[] }[]): Buffer {
  const zip = new AdmZip();
  slides.forEach((s, i) => {
    const paras = [s.title, ...s.bullets].map((t) => `<a:p><a:r><a:t>${escapeXml(t)}</a:t></a:r></a:p>`).join("");
    const xml =
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
      'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">' +
      `<p:cSld><p:spTree><p:sp><p:txBody>${paras}</p:txBody></p:sp></p:spTree></p:cSld></p:sld>`;
    zip.addFile(`ppt/slides/slide${i + 1}.xml`, Buffer.from(xml, "utf8"));
  });
  return zip.toBuffer();
}

/** A minimal .docx: word/document.xml with <w:p>/<w:t> runs. */
function buildDocx(paragraphs: string[]): Buffer {
  const zip = new AdmZip();
  const body = paragraphs.map((t) => `<w:p><w:r><w:t xml:space="preserve">${escapeXml(t)}</w:t></w:r></w:p>`).join("");
  const xml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    `<w:body>${body}</w:body></w:document>`;
  zip.addFile("word/document.xml", Buffer.from(xml, "utf8"));
  return zip.toBuffer();
}

/** Large black-on-white printed text, easy for OCR. */
function buildPng(lines: string[]): Buffer {
  const width = 1400;
  const lineHeight = 64;
  const canvas = createCanvas(width, 80 + lines.length * lineHeight);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#000000";
  ctx.font = "40px Arial";
  lines.forEach((line, i) => ctx.fillText(line, 40, 70 + i * lineHeight));
  return canvas.toBuffer("image/png");
}

export function buildFixtures(): void {
  fs.mkdirSync(GENERATED_DIR, { recursive: true });
  const pdf = JSON.parse(fs.readFileSync(path.join(RAG_FIXTURES, "cell-biology.pdf.json"), "utf8")) as { pages: string[] };
  const deck = JSON.parse(fs.readFileSync(path.join(RAG_FIXTURES, "plant-physiology.slides.json"), "utf8")) as {
    slides: { title: string; bullets: string[] }[];
  };
  const out: Record<keyof typeof FIXTURE_FILES, Buffer> = {
    // The first two pages only (cell theory, membranes): no mitochondria, so the web-page question stays unambiguous.
    pdf: buildPdf(pdf.pages.slice(0, 2)),
    pptx: buildPptx(deck.slides),
    docx: buildDocx(DOCX_PARAGRAPHS),
    txt: Buffer.from(TXT_CONTENT, "utf8"),
    csv: fs.readFileSync(path.join(RAG_FIXTURES, "chemistry-elements.csv")),
    png: buildPng(PNG_LINES),
  };
  for (const [kind, buf] of Object.entries(out)) {
    fs.writeFileSync(path.join(GENERATED_DIR, FIXTURE_FILES[kind as keyof typeof FIXTURE_FILES]), buf);
  }
}
