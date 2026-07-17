import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { NumberTicker } from "./number-ticker";

describe("NumberTicker", () => {
  it("renders the target value", () => {
    render(<NumberTicker value={7} />);
    expect(screen.getByText("7")).toBeInTheDocument();
  });

  it("exposes the final value as an accessible label", () => {
    render(<NumberTicker value={42} />);
    expect(screen.getByLabelText("42")).toBeInTheDocument();
  });
});
