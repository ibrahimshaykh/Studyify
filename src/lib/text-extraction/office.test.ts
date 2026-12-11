// NOTE: adm-zip mis-detects Buffers under jsdom (realm mismatch), so run in node.
// @vitest-environment node
import { describe, it, expect } from "vitest";
import AdmZip from "adm-zip";
import { extractPptxSegments, extractDocxSegments } from "./office";

const slide = (t: string) => `<a:p><a:r><a:t>${t}</a:t></a:r></a:p>`;
const para = (t: string, style?: string) =>
  `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ""}<w:r><w:t>${t}</w:t></w:r></w:p>`;
const docx = (body: string) => {
  const zip = new AdmZip();
  zip.addFile("word/document.xml", Buffer.from(`<w:document><w:body>${body}</w:body></w:document>`));
  return zip.toBuffer();
};

describe("extractPptxSegments", () => {
  it("orders slides numerically and labels them Slide n", () => {
    const zip = new AdmZip();
    for (const n of [10, 2, 1]) zip.addFile(`ppt/slides/slide${n}.xml`, Buffer.from(slide(`Text ${n}`)));
    const segs = extractPptxSegments(zip.toBuffer());
    expect(segs.map((s) => s.loc.label)).toEqual(["Slide 1", "Slide 2", "Slide 10"]);
    expect(segs[2]).toEqual({
      text: "Text 10",
      loc: { kind: "slide", start: 10, end: 10, label: "Slide 10" },
    });
  });

  it("drops empty slides", () => {
    const zip = new AdmZip();
    zip.addFile("ppt/slides/slide1.xml", Buffer.from("<a:p></a:p>"));
    zip.addFile("ppt/slides/slide2.xml", Buffer.from(slide("Hi")));
    expect(extractPptxSegments(zip.toBuffer())).toHaveLength(1);
  });

  it("rejects an entry whose declared size exceeds the zip-bomb cap", () => {
    const zip = new AdmZip();
    zip.addFile("ppt/slides/slide1.xml", Buffer.from(slide("tiny")));
    zip.getEntries()[0].header.size = 25 * 1024 * 1024;
    expect(() => extractPptxSegments(zip.toBuffer())).toThrow(/too large/i);
  });
});

describe("extractDocxSegments", () => {
  it("splits into section segments by heading", () => {
    const segs = extractDocxSegments(
      docx(
        para("Intro", "Heading1") + para("Body one") + para("Details", "Heading2") + para("Body two")
      )
    );
    expect(segs).toEqual([
      { text: "Body one", loc: { kind: "section", label: "Intro" } },
      { text: "Body two", loc: { kind: "section", label: "Details" } },
    ]);
  });

  it("keeps text before the first heading and truncates long labels to 60 chars", () => {
    const long = "H".repeat(100);
    const segs = extractDocxSegments(docx(para("Preface") + para(long, "Title") + para("x")));
    expect(segs[0].loc.kind).toBe("none");
    expect(segs[0].text).toBe("Preface");
    expect(segs[1].loc.label.length).toBeLessThanOrEqual(60);
    expect(segs[1].loc.label.endsWith("\u2026")).toBe(true);
    expect(segs[1].loc.label).not.toContain("\uFFFD");
  });

  it("returns one none segment without headings", () => {
    expect(extractDocxSegments(docx(para("a") + para("b")))).toEqual([
      { text: "a\nb", loc: { kind: "none", label: "" } },
    ]);
  });

  it("returns [] when document.xml is missing", () => {
    const zip = new AdmZip();
    zip.addFile("word/other.xml", Buffer.from("<x/>"));
    expect(extractDocxSegments(zip.toBuffer())).toEqual([]);
  });
});
