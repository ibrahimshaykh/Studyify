import AdmZip from "adm-zip";
import { MAX_ZIP_ENTRY_SIZE } from "@/lib/constants";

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

// .pptx — slide text lives in ppt/slides/slideN.xml, runs are <a:t>, paras <a:p>.
export function extractPptxText(buffer: Buffer): string {
  const zip = new AdmZip(buffer);
  const slides = zip
    .getEntries()
    .filter((e) => /^ppt\/slides\/slide\d+\.xml$/i.test(e.entryName))
    .sort((a, b) => slideNum(a.entryName) - slideNum(b.entryName));

  const parts: string[] = [];
  for (const e of slides) {
    const text = xmlToText(safeGetEntryData(e).toString("utf8"), "a:p", ["a:br"]);
    if (text) parts.push(text);
  }
  return parts.join("\n\n");
}

// .docx — body text lives in word/document.xml, runs are <w:t>, paras <w:p>.
export function extractDocxText(buffer: Buffer): string {
  const zip = new AdmZip(buffer);
  const entry = zip.getEntry("word/document.xml");
  if (!entry) return "";
  return xmlToText(safeGetEntryData(entry).toString("utf8"), "w:p", ["w:br", "w:tab"]);
}
