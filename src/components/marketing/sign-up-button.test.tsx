/// <reference types="vitest" />
import React from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { SignUpButton } from "./sign-up-button";

describe("SignUpButton", () => {
  it("calls router.push with '/sign-up' when clicked", () => {
    const mockPush = vi.fn();
    const mockRouter = {
      push: mockPush,
      back: vi.fn(),
      forward: vi.fn(),
      prefetch: vi.fn(),
      replace: vi.fn(),
      refresh: vi.fn(),
      prefetchScroll: vi.fn(),
    };

    const { container } = render(
      <AppRouterContext.Provider value={mockRouter as any}>
        <SignUpButton />
      </AppRouterContext.Provider>
    );

    const button = screen.getByRole("button", { name: /get started for free/i });
    fireEvent.click(button);

    expect(mockPush).toHaveBeenCalledWith("/sign-up");
    expect(mockPush).toHaveBeenCalledTimes(1);
  });
});
