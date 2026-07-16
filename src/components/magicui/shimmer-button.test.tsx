import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ShimmerButton } from "./shimmer-button";

describe("ShimmerButton", () => {
  it("renders children and forwards click handler", async () => {
    const onClick = vi.fn();
    render(<ShimmerButton onClick={onClick}>Get started</ShimmerButton>);
    await userEvent.click(screen.getByRole("button", { name: "Get started" }));
    expect(onClick).toHaveBeenCalledOnce();
  });

  it("forwards the disabled prop", () => {
    render(<ShimmerButton disabled>Get started</ShimmerButton>);
    expect(screen.getByRole("button", { name: "Get started" })).toBeDisabled();
  });
});
