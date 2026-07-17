import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { TentacleLoader, tentaclePath } from "./tentacle-loader";

describe("tentaclePath", () => {
  it("anchors the strand at the given x", () => {
    expect(tentaclePath(24, 1)).toMatch(/^M 24 2/);
  });

  it("mirrors the curve when sway flips sign", () => {
    expect(tentaclePath(24, 1)).not.toBe(tentaclePath(24, -1));
    // Straight strand at zero sway: every control x collapses to the anchor.
    expect(tentaclePath(24, 0)).toBe("M 24 2 C 24 18, 24 34, 24 46 C 24 55, 24 60, 24 62");
  });
});

describe("TentacleLoader", () => {
  it("announces itself as a status region with the given label", () => {
    render(<TentacleLoader label="Fetching insights" />);
    expect(screen.getByRole("status", { name: "Fetching insights" })).toBeInTheDocument();
    expect(screen.getByText("Fetching insights…")).toBeInTheDocument();
  });

  it("defaults its label to Loading", () => {
    render(<TentacleLoader />);
    expect(screen.getByRole("status", { name: "Loading" })).toBeInTheDocument();
  });
});
