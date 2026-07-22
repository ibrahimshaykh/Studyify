import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { FEATURES, FeatureGrid } from "./feature-grid";

describe("FeatureGrid", () => {
  it("renders every feature's title and body as readable 2D cards", () => {
    render(<FeatureGrid />);
    for (const feature of FEATURES) {
      expect(screen.getByRole("heading", { name: feature.title })).toBeInTheDocument();
      expect(screen.getByText(feature.body)).toBeInTheDocument();
    }
  });

  it("lays the cards out one column on phones and two from sm up", () => {
    const { container } = render(<FeatureGrid />);
    const grid = container.querySelector(".grid") as HTMLElement;
    expect(grid).toHaveClass("grid-cols-1");
    expect(grid).toHaveClass("sm:grid-cols-2");
  });
});
