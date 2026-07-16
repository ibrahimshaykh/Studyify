import { render, screen, fireEvent } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SignUpButton } from "./sign-up-button";

const mockPush = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mockPush }),
}));

describe("SignUpButton", () => {
  it("calls router.push with '/sign-up' when clicked", () => {
    render(<SignUpButton />);

    const button = screen.getByRole("button", { name: /get started for free/i });
    fireEvent.click(button);

    expect(mockPush).toHaveBeenCalledWith("/sign-up");
    expect(mockPush).toHaveBeenCalledTimes(1);
  });
});
