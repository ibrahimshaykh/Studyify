import { describe, it, expect } from "vitest";
import { parseSections, stripInline } from "./markdown-sections";

describe("stripInline", () => {
  it("strips bold, italic, code, and link markdown down to plain text", () => {
    expect(stripInline("**bold** and *italic* and `code` and [a link](http://x.com)")).toBe(
      "bold and italic and code and a link"
    );
  });
});

describe("parseSections", () => {
  it("splits markdown into heading/lines sections", () => {
    const md = "## Overview\nFirst line.\nSecond line.\n\n## Key Points\n- Point one\n- Point two";
    const sections = parseSections(md);
    expect(sections).toEqual([
      { heading: "Overview", lines: ["First line.", "Second line."] },
      { heading: "Key Points", lines: ["• Point one", "• Point two"] },
    ]);
  });

  it("collects content before the first heading under 'Summary'", () => {
    const sections = parseSections("Just some text with no heading.");
    expect(sections[0].heading).toBe("Summary");
    expect(sections[0].lines).toEqual(["Just some text with no heading."]);
  });
});
