import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Spotlight } from "./spotlight";

describe("Spotlight", () => {
  it("renders a decorative, non-interactive glow element", () => {
    const { container } = render(<Spotlight />);
    const el = container.firstElementChild;
    expect(el).not.toBeNull();
    expect(el).toHaveAttribute("aria-hidden", "true");
  });

  it("merges an extra className onto the root element", () => {
    const { container } = render(<Spotlight className="top-0" />);
    expect(container.firstElementChild).toHaveClass("top-0");
  });
});
