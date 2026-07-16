import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { FeatureGrid } from "./feature-grid";

describe("FeatureGrid", () => {
  it("renders all four feature titles and bodies", () => {
    render(<FeatureGrid />);

    expect(screen.getByText("AI-grounded chat")).toBeInTheDocument();
    expect(screen.getByText("Instant summaries")).toBeInTheDocument();
    expect(screen.getByText("Adaptive quizzes")).toBeInTheDocument();
    expect(screen.getByText("Study analytics")).toBeInTheDocument();
    expect(
      screen.getByText(/Ask questions over your own notes/i),
    ).toBeInTheDocument();
  });
});
