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
  const sections: { label: string; parts: string[] }[] = [];
  let current: { label: string; parts: string[] } | null = null;
  const intro = article.title?.trim() || docTitle;

  // Readability wraps content in a single div; descend until multiple blocks.
  let root: Element = doc.body;
  while (root.children.length === 1 && /^(DIV|SECTION|ARTICLE|MAIN)$/i.test(root.children[0].tagName)) {
    root = root.children[0];
  }

  for (const el of Array.from(root.children)) {
    const text = (el.textContent ?? "").trim();
    if (/^H[12]$/i.test(el.tagName)) {
      current = { label: label(text), parts: [] };
      sections.push(current);
      continue;
    }
    if (!text) continue;
    if (!current) {
      current = { label: intro ? label(intro) : "", parts: [] };
      sections.push(current);
    }
    current.parts.push(text);
  }

  const built = sections
    .map((s) => ({ label: s.label, text: normalizeText(s.parts.join("\n\n")) }))
    .filter((s) => s.text);
  const total = built.reduce((n, s) => n + s.text.length, 0);
  if (total < MIN_TEXT_CHARS) throw new IngestError("URL_NO_CONTENT");

  const hasHeadings = sections.length > 1 || (sections[0] && sections[0].label !== label(intro));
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
