import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { FeatureGrid } from "./feature-grid";

describe("FeatureGrid", () => {
  it("renders a spacer providing scroll distance for the 3D orbit", () => {
    const { container } = render(<FeatureGrid />);
    const spacer = container.firstElementChild as HTMLElement;
    expect(spacer).not.toBeNull();
    expect(spacer.style.height).toBe("720vh");
  });
});
