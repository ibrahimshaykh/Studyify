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
