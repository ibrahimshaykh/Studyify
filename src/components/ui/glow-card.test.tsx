import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { GlowCard, tiltFromPointer } from "./glow-card";

describe("tiltFromPointer", () => {
  it("returns zero tilt at the exact center", () => {
    expect(tiltFromPointer(100, 50, 200, 100, 6)).toEqual({ rotateX: 0, rotateY: 0 });
  });

  it("returns zero tilt when the element has no size", () => {
    expect(tiltFromPointer(10, 10, 0, 0, 6)).toEqual({ rotateX: 0, rotateY: 0 });
  });

  it("tilts the top edge toward the viewer when the pointer is at the top", () => {
    const { rotateX } = tiltFromPointer(100, 0, 200, 100, 6);
    expect(rotateX).toBeCloseTo(-6);
  });

  it("tilts the right edge toward the viewer when the pointer is at the right", () => {
    const { rotateY } = tiltFromPointer(200, 50, 200, 100, 6);
    expect(rotateY).toBeCloseTo(6);
  });

  it("clamps tilt when the pointer is outside the element bounds", () => {
    const { rotateX, rotateY } = tiltFromPointer(400, -100, 200, 100, 6);
    expect(Math.abs(rotateX)).toBeLessThanOrEqual(6);
    expect(Math.abs(rotateY)).toBeLessThanOrEqual(6);
  });
});

describe("GlowCard", () => {
  it("renders its children", () => {
    render(
      <GlowCard>
        <p>Storage used</p>
      </GlowCard>,
    );
    expect(screen.getByText("Storage used")).toBeInTheDocument();
  });

  it("merges a custom className onto the card", () => {
    render(
      <GlowCard className="p-4" data-testid="glow-card">
        <p>content</p>
      </GlowCard>,
    );
    expect(screen.getByTestId("glow-card")).toHaveClass("p-4");
  });
});
