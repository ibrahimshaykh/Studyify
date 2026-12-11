// @vitest-environment node
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/net/safe-fetch", () => ({ safeFetchText: vi.fn() }));

import { safeFetchText } from "@/lib/net/safe-fetch";
import { extractUrlSegments, htmlToSegments } from "./url";

const fixture = (n: string) => readFileSync(join(process.cwd(), "tests/fixtures/html", n), "utf8");
const base = "https://example.com/notes/page";
const mockFetch = vi.mocked(safeFetchText);

beforeEach(() => mockFetch.mockReset());

describe("htmlToSegments", () => {
  it("extracts article text and drops chrome", () => {
    const { title, segments } = htmlToSegments(fixture("article.html"), base);
    const all = segments.map((s) => s.text).join("\n");
    expect(title).toBe("How Photosynthesis Works");
    expect(all).toContain("chloroplasts");
    expect(all).not.toMatch(/NAVJUNK|FOOTERJUNK|SCRIPTJUNK/);
  });

  it("drops nav and aside on nav-heavy pages", () => {
    const { segments } = htmlToSegments(fixture("nav-heavy.html"), base);
    const all = segments.map((s) => s.text).join("\n");
    expect(all).toContain("Mitochondria");
    expect(all).not.toMatch(/NAVJUNK|ASIDEJUNK|FOOTERJUNK/);
  });

  it("splits into one section per h1/h2", () => {
    const { segments } = htmlToSegments(fixture("headings.html"), base);
    const labels = segments.map((s) => s.loc.label);
    expect(labels).toEqual(expect.arrayContaining(["Cell Membrane", "Nucleus", "Mitochondria"]));
    expect(segments.every((s) => s.loc.kind === "section")).toBe(true);
    const nucleus = segments.find((s) => s.loc.label === "Nucleus")!;
    expect(nucleus.text).toContain("chromatin");
    expect(nucleus.text).not.toContain("aerobic");
  });

  it("throws URL_NO_CONTENT for short pages", () => {
    expect(() => htmlToSegments(fixture("short.html"), base)).toThrowError(
      expect.objectContaining({ code: "URL_NO_CONTENT" }),
    );
  });
});

const FILL = "Filler sentence about cells and membranes that pads the page well past the minimum length. ".repeat(3);
const page = (body: string, head = "<title>T</title>") =>
  `<!DOCTYPE html><html><head>${head}</head><body><article>${body}</article></body></html>`;
const textOf = (html: string) => htmlToSegments(html, base).segments.map((s) => s.text).join("\n---\n");

describe("htmlToSegments structure", () => {
  it("finds nested headings (wikipedia style)", () => {
    const { segments } = htmlToSegments(
      page(`<p>${FILL}</p><div class="mw-heading"><h2>History</h2></div><p>${FILL}</p>`),
      base,
    );
    expect(segments.map((s) => s.loc.label)).toEqual(["T", "History"]);
    expect(segments[1].loc.kind).toBe("section");
  });

  it("keeps minified list items on separate lines", () => {
    expect(textOf(page(`<ul><li>alpha</li><li>beta</li></ul><p>${FILL}</p>`))).toContain("alpha\nbeta");
  });

  it("turns br into a newline", () => {
    expect(textOf(page(`<p>one<br>two</p><p>${FILL}</p>`))).toContain("one\ntwo");
  });

  it("joins table cells with a pipe", () => {
    expect(textOf(page(`<table><tr><td>x</td><td>y</td></tr></table><p>${FILL}</p>`))).toContain("x | y");
  });

  it("keeps bare text nodes next to headings", () => {
    const { segments } = htmlToSegments(page(`<h2>Head</h2>bare words here<p>${FILL}</p>`), base);
    expect(segments.find((s) => s.loc.label === "Head")!.text).toContain("bare words here");
  });

  it("truncates a 70 char heading to 60 chars with an ellipsis", () => {
    const h = "H".repeat(70);
    const { segments } = htmlToSegments(page(`<h2>${h}</h2><p>${FILL}</p>`), base);
    const l = segments.find((s) => s.loc.kind === "section")!.loc.label;
    expect(l).toHaveLength(60);
    expect(l.endsWith("\u2026")).toBe(true);
  });

  it("labels the lead-in with the title", () => {
    const { segments } = htmlToSegments(page(`<p>${FILL}</p><h2>Next</h2><p>${FILL}</p>`, "<title>My Title</title>"), base);
    expect(segments[0].loc.label).toBe("My Title");
  });

  it("falls back to the hostname for the title", () => {
    const { title } = htmlToSegments(`<html><body><div><p>${FILL}</p></div></body></html>`, base);
    expect(title).toBe("example.com");
  });

  it("throws URL_NO_CONTENT when readability finds nothing", () => {
    expect(() => htmlToSegments("<html><body></body></html>", base)).toThrowError(
      expect.objectContaining({ code: "URL_NO_CONTENT" }),
    );
  });
});

describe("extractUrlSegments", () => {
  it("routes html through the readability path", async () => {
    mockFetch.mockResolvedValue({
      finalUrl: "https://example.com/final",
      contentType: "text/html",
      body: fixture("article.html"),
    });
    const r = await extractUrlSegments("https://example.com/x");
    expect(r.finalUrl).toBe("https://example.com/final");
    expect(r.title).toBe("How Photosynthesis Works");
    expect(r.segments.length).toBeGreaterThan(0);
  });

  it("returns one none segment for text/plain", async () => {
    const body = "Plain text notes. ".repeat(20);
    mockFetch.mockResolvedValue({
      finalUrl: "https://example.com/files/notes.txt",
      contentType: "text/plain",
      body,
    });
    const r = await extractUrlSegments("https://example.com/files/notes.txt");
    expect(r.title).toBe("notes.txt");
    expect(r.segments).toHaveLength(1);
    expect(r.segments[0].loc).toEqual({ kind: "none", label: "" });
  });
});
