import { describe, it, expect } from "vitest";
import { normalizeText } from "./normalize";

describe("normalizeText", () => {
  it("applies NFC", () => {
    expect(normalizeText("é")).toBe("é");
  });
  it("strips control chars except newline and tab", () => {
    expect(normalizeText("a\u0000b\u0007c\td\ne")).toBe("abc\td\ne");
  });
  it("collapses more than two blank lines", () => {
    expect(normalizeText("a\n\n\n\n\nb")).toBe("a\n\nb");
  });
  it("trims", () => {
    expect(normalizeText("  \n hi \n\n")).toBe("hi");
  });
});
