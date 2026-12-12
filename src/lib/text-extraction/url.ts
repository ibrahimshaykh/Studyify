import { Readability } from "@mozilla/readability";
import { parseHTML } from "linkedom";
import { safeFetchText } from "@/lib/net/safe-fetch";
import { IngestError } from "@/lib/rag/errors";
import type { Segment } from "@/lib/rag/types";
import { normalizeText } from "./normalize";

const MIN_TEXT_CHARS = 200;
const MAX_LABEL = 60;
const STRIP = "script,style,noscript,nav,footer,aside,form,iframe";

function hostnameOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

function label(text: string): string {
  const t = text.replace(/\s+/g, " ").trim();
  return t.length > MAX_LABEL ? t.slice(0, MAX_LABEL - 1) + "…" : t;
}

type Section = { label: string; heading: boolean; lines: string[] };

const BLOCK = new Set([
  "p", "li", "ul", "ol", "tr", "table", "pre", "blockquote", "div", "section", "article",
  "main", "dd", "dt", "dl", "figure", "figcaption", "h3", "h4", "h5", "h6", "thead", "tbody", "hr",
]);

/** Document-order walk: h1/h2 (at any depth) open sections; block ends flush a line. */
function walkSections(root: Element, intro: string): Section[] {
  const sections: Section[] = [{ label: intro ? label(intro) : "", heading: false, lines: [] }];
  let line = "";
  const flush = () => {
    const t = line.replace(/[ \t]+\n/g, "\n").trim();
    if (t) sections[sections.length - 1].lines.push(t);
    line = "";
  };
  const walk = (node: Node, inPre: boolean) => {
    if (node.nodeType === 3) {
      const t = node.textContent ?? "";
      line += inPre ? t : t.replace(/\s+/g, " ");
      return;
    }
    if (node.nodeType !== 1) return;
    const el = node as Element;
    const tag = el.tagName.toLowerCase();
    if (tag === "h1" || tag === "h2") {
      flush();
      sections.push({ label: label(el.textContent ?? ""), heading: true, lines: [] });
      return;
    }
    if (tag === "br") {
      line += "\n";
      return;
    }
    if (tag === "tr") {
      flush();
      const cells = Array.from(el.children)
        .map((c) => (c.textContent ?? "").replace(/\s+/g, " ").trim())
        .filter(Boolean);
      line = cells.join(" | ");
      flush();
      return;
    }
    const block = BLOCK.has(tag);
    if (block) flush();
    const pre = inPre || tag === "pre";
    for (const child of Array.from(el.childNodes)) walk(child, pre);
    if (block) flush();
  };
  for (const child of Array.from(root.childNodes)) walk(child, false);
  flush();
  return sections;
}

/** Pure: HTML string -> title + segments. Throws URL_NO_CONTENT when too little text. */
export function htmlToSegments(
  html: string,
  baseUrl: string,
): { title: string; segments: Segment[] } {
  const { document } = parseHTML(html);
  const docTitle = document.querySelector("title")?.textContent?.trim() ?? "";
  document.querySelectorAll(STRIP).forEach((el: Element) => el.remove());

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const article = new Readability(document as any).parse();
  if (!article?.content) throw new IngestError("URL_NO_CONTENT");

  const title = article.title?.trim() || docTitle || hostnameOf(baseUrl);

  const { document: doc } = parseHTML(`<html><body>${article.content}</body></html>`);
  const intro = article.title?.trim() || docTitle;
  const sections = walkSections(doc.body, intro);

  const built = sections
    .map((s) => ({ label: s.label, text: normalizeText(s.lines.join("\n")) }))
    .filter((s) => s.text);
  const total = built.reduce((n, s) => n + s.text.length, 0);
  if (total < MIN_TEXT_CHARS) throw new IngestError("URL_NO_CONTENT");

  const hasHeadings = sections.some((s) => s.heading);
  if (!hasHeadings || built.length === 0) {
    return {
      title,
      segments: [{ text: normalizeText(built.map((s) => s.text).join("\n\n")), loc: { kind: "none", label: "" } }],
    };
  }
  return {
    title,
    segments: built.map((s) => ({
      text: s.text,
      loc: s.label ? { kind: "section", label: s.label } : { kind: "none", label: "" },
    })),
  };
}

function plainTitle(finalUrl: string): string {
  try {
    const last = new URL(finalUrl).pathname.split("/").filter(Boolean).pop();
    if (last) return decodeURIComponent(last);
  } catch {
    // fall through
  }
  return hostnameOf(finalUrl);
}

export async function extractUrlSegments(
  url: string,
): Promise<{ title: string; finalUrl: string; segments: Segment[] }> {
  const { finalUrl, contentType, body } = await safeFetchText(url);
  if (contentType === "text/plain") {
    const text = normalizeText(body);
    if (!text) throw new IngestError("URL_NO_CONTENT");
    return { title: plainTitle(finalUrl), finalUrl, segments: [{ text, loc: { kind: "none", label: "" } }] };
  }
  return { finalUrl, ...htmlToSegments(body, finalUrl) };
}
