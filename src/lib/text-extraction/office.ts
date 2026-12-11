import AdmZip from "adm-zip";
import { MAX_ZIP_ENTRY_SIZE } from "@/lib/constants";
import type { Segment } from "@/lib/rag/types";
import { normalizeText } from "./normalize";

// ── XML helpers ──────────────────────────────────────────────────────────────
function decodeEntities(s: string): string {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&amp;/g, "&"); // ampersand last so we don't double-decode
}

function xmlToText(xml: string, paraTag: string, breakTags: string[] = []): string {
  let out = xml.replace(new RegExp(`<${paraTag}\\b[^>]*>`, "g"), "\n");
  for (const t of breakTags) {
    out = out.replace(new RegExp(`<${t}\\b[^>]*/?>`, "g"), "\n");
  }
  out = out.replace(/<[^>]+>/g, ""); // strip remaining tags (keeps run text)
  return decodeEntities(out).replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

// Reject any entry that declares itself bigger than the cap BEFORE decompressing
// it — protects against zip-bomb uploads (a tiny compressed file that claims a
// huge uncompressed size).
function safeGetEntryData(entry: AdmZip.IZipEntry): Buffer {
  if (entry.header.size > MAX_ZIP_ENTRY_SIZE) {
    throw new Error("Archive entry too large to process safely.");
  }
  return entry.getData();
}

function slideNum(name: string): number {
  const m = name.match(/slide(\d+)\.xml$/i);
  return m ? Number(m[1]) : 0;
}

// .pptx � slide text lives in ppt/slides/slideN.xml, runs are <a:t>, paras <a:p>.
export function extractPptxSegments(buffer: Buffer): Segment[] {
  const zip = new AdmZip(buffer);
  const slides = zip
    .getEntries()
    .filter((e) => /^ppt\/slides\/slide\d+\.xml$/i.test(e.entryName))
    .sort((a, b) => slideNum(a.entryName) - slideNum(b.entryName));

  const out: Segment[] = [];
  for (const e of slides) {
    const text = normalizeText(
      xmlToText(safeGetEntryData(e).toString("utf8"), "a:p", ["a:br"])
    );
    if (!text) continue;
    const n = slideNum(e.entryName);
    out.push({ text, loc: { kind: "slide", start: n, end: n, label: `Slide ${n}` } });
  }
  return out;
}

const HEADING_STYLE = /<w:pStyle\b[^>]*w:val="(?:Heading\d*|Title)"/i;
const MAX_LABEL = 60;

function headingLabel(s: string): string {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > MAX_LABEL ? t.slice(0, MAX_LABEL - 1) + "�" : t;
}

// .docx � body text lives in word/document.xml, runs are <w:t>, paras <w:p>.
// Heading paragraphs (Title / Heading N styles) start a new `section` segment
// labelled by the heading text; text before the first heading is kind "none".
export function extractDocxSegments(buffer: Buffer): Segment[] {
  const zip = new AdmZip(buffer);
  const entry = zip.getEntry("word/document.xml");
  if (!entry) return [];
  const xml = safeGetEntryData(entry).toString("utf8");

  const sections: { label: string | null; paras: string[] }[] = [{ label: null, paras: [] }];
  for (const m of xml.matchAll(/<w:p\b[^>]*>([\s\S]*?)<\/w:p>/g)) {
    const text = xmlToText(m[1], "w:p", ["w:br", "w:tab"]);
    if (!text) continue;
    if (HEADING_STYLE.test(m[1])) {
      sections.push({ label: headingLabel(text), paras: [] });
    } else {
      sections[sections.length - 1].paras.push(text);
    }
  }

  const out: Segment[] = [];
  for (const s of sections) {
    const text = normalizeText(s.paras.join("\n"));
    if (!text) continue;
    out.push(
      s.label === null
        ? { text, loc: { kind: "none", label: "" } }
        : { text, loc: { kind: "section", label: s.label } }
    );
  }
  return out;
}
