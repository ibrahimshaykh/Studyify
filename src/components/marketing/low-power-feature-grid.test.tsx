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

  it("wires a translateY transform for the scroll-linked parallax", () => {
    const { container } = render(<LowPowerFeatureGrid />);
    const grid = container.firstElementChild as HTMLElement;
    // framer-motion writes the `style={{ y }}` MotionValue straight to the
    // DOM node's `transform` as `translateY(...)` on mount, independent of
    // actual scroll position -- this catches a regression that drops the
    // useScroll/useTransform/style={{ y }} wiring entirely, which the
    // content/class assertions above wouldn't notice.
    expect(grid.style.transform).toContain("translateY");
  });
});
