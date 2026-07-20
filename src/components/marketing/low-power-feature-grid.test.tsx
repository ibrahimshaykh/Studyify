import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { FEATURES } from "./feature-grid";
import { LowPowerFeatureGrid } from "./low-power-feature-grid";

describe("LowPowerFeatureGrid", () => {
  it("renders every feature's title and body", () => {
    render(<LowPowerFeatureGrid />);
    for (const feature of FEATURES) {
      expect(screen.getByRole("heading", { name: feature.title })).toBeInTheDocument();
      expect(screen.getByText(feature.body)).toBeInTheDocument();
    }
  });

  it("stacks to a single column below sm and 2 columns at sm and up", () => {
    const { container } = render(<LowPowerFeatureGrid />);
    const grid = container.firstElementChild as HTMLElement;
    expect(grid).toHaveClass("grid-cols-1");
    expect(grid).toHaveClass("sm:grid-cols-2");
  });
});
