import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import type { Citation } from "@/lib/rag/types";
import { MarkdownMessage, MarkdownText } from "./markdown-content";

const cite: Citation = {
  id: "S1",
  noteId: "507f1f77bcf86cd799439012",
  sourceName: "Biology.pdf",
  locLabel: "p. 2",
  snippet: "Mitosis splits the nucleus…",
  score: 0.9,
};

describe("MarkdownMessage", () => {
  it("renders a Markdown table as a real table, with citation chips inside its cells", () => {
    const text = ["| Phase | What happens |", "| --- | --- |", "| Metaphase | Chromosomes line up [S1] |"].join("\n");
    const { container } = render(<MarkdownMessage text={text} citations={[cite]} />);
    expect(screen.getByRole("table")).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Phase" })).toBeInTheDocument();
    expect(screen.getByRole("cell", { name: "Metaphase" })).toBeInTheDocument();
    expect(screen.getByLabelText(/^Source S1:/)).toBeInTheDocument();
    expect(container).not.toHaveTextContent("| --- |");
  });

  it("typesets inline $…$ and display $$…$$ math instead of showing LaTeX source", () => {
    const text = "where $m$ is the number of inputs:\n\n$$\ny_k = \\text{sigmoid}\\left(\\sum_{j=1}^{m} w_{jk} x_j\\right)\n$$\n";
    const { container } = render(<MarkdownMessage text={text} citations={[]} />);
    expect(container.querySelectorAll(".katex").length).toBeGreaterThanOrEqual(2);
    expect(container.querySelector(".katex-display")).not.toBeNull();
    // KaTeX keeps the source for screen readers in MathML annotations; the visible text has no raw commands.
    const visible = [...container.querySelectorAll(".katex-html")].map((n) => n.textContent).join(" ");
    expect(visible).not.toContain("\\text");
    expect(visible).not.toContain("$");
  });

  it("centres a formula the model wrote as one-line $$…$$ or \\[…\\]", () => {
    const { container } = render(
      <MarkdownMessage text={"Sigmoid:\n$$f(x) = \\frac{1}{1+e^{-x}}$$\nand \\[y = mx\\]"} citations={[]} />,
    );
    expect(container.querySelectorAll(".katex-display")).toHaveLength(2);
  });

  it("keeps an escaped dollar sign as a plain dollar sign", () => {
    const { container } = render(<MarkdownMessage text={"Tuition is \\$5 and \\$10 per hour."} citations={[]} />);
    expect(container).toHaveTextContent("Tuition is $5 and $10 per hour.");
    expect(container.querySelector(".katex")).toBeNull();
  });

  it("shows a malformed formula as text instead of breaking the message", () => {
    const { container } = render(<MarkdownMessage text={"Broken $\\frac{1}{$ formula [S1]."} citations={[cite]} />);
    expect(container).toHaveTextContent("formula");
    expect(screen.getByLabelText(/^Source S1:/)).toBeInTheDocument();
  });
});

describe("MarkdownText", () => {
  it("renders tables and math in summaries too", () => {
    const { container } = render(<MarkdownText text={"| a | b |\n| - | - |\n| 1 | $x^2$ |"} />);
    expect(screen.getByRole("table")).toBeInTheDocument();
    expect(container.querySelector(".katex")).not.toBeNull();
  });
});
