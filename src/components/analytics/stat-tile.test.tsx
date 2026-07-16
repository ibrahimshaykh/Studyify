import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { StatTile } from "./stat-tile";

describe("StatTile", () => {
  it("renders a label and value", () => {
    render(<StatTile label="Notes" value={12} />);
    expect(screen.getByText("Notes")).toBeInTheDocument();
    expect(screen.getByText("12")).toBeInTheDocument();
  });

  it("formats a byte-size value as a human-readable string when unit='bytes'", () => {
    render(<StatTile label="Storage" value={1_572_864} unit="bytes" />);
    expect(screen.getByText("1.5 MB")).toBeInTheDocument();
  });
});
