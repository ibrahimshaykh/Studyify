import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AnimatedGradientText } from "./animated-gradient-text";

describe("AnimatedGradientText", () => {
  it("renders its children as text content", () => {
    render(<AnimatedGradientText>Study smarter</AnimatedGradientText>);
    expect(screen.getByText("Study smarter")).toBeInTheDocument();
  });
});
