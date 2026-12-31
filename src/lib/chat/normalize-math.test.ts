import { describe, it, expect } from "vitest";
import { normalizeMath } from "./normalize-math";

describe("normalizeMath", () => {
  it("turns a one-line $$…$$ that stands alone into a display block", () => {
    expect(normalizeMath("Intro:\n$$f(x) = \\frac{1}{1+e^{-x}}$$\nAfter.")).toBe(
      "Intro:\n\n$$\nf(x) = \\frac{1}{1+e^{-x}}\n$$\n\nAfter.",
    );
  });

  it("leaves $$…$$ inside a sentence inline", () => {
    const text = "The output is $$y_k$$ for neuron k.";
    expect(normalizeMath(text)).toBe(text);
  });

  it("turns \\[…\\] (one line or several) into a display block", () => {
    expect(normalizeMath("A \\[x^2\\] B")).toBe("A \n\n$$\nx^2\n$$\n\n B");
    expect(normalizeMath("\\[\na + b\n\\]")).toBe("\n\n$$\na + b\n$$\n\n");
  });

  it("turns \\(…\\) into inline $…$", () => {
    expect(normalizeMath("where \\(m\\) is the count")).toBe("where $m$ is the count");
  });

  it("does not touch fenced or inline code", () => {
    const text = "```latex\n$$a$$\n\\(b\\)\n```\nand `\\(c\\)`";
    expect(normalizeMath(text)).toBe(text);
  });

  it("keeps an already well-formed display block as is", () => {
    const text = "$$\ny = mx + b\n$$";
    expect(normalizeMath(text)).toBe(text);
  });
});
