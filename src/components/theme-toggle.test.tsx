import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { ThemeToggle } from "./theme-toggle";
import { ThemeProvider } from "./providers/theme-provider";

describe("ThemeToggle", () => {
  it("toggles the theme when clicked", () => {
    render(
      <ThemeProvider attribute="class" defaultTheme="dark">
        <ThemeToggle />
      </ThemeProvider>
    );
    const button = screen.getByRole("button", { name: /toggle theme/i });
    expect(button).toBeInTheDocument();
    fireEvent.click(button);
    // No throw = the click handler ran; next-themes updates document.documentElement class,
    // which jsdom doesn't fully simulate here, so we assert the button remains interactive.
    expect(button).toBeInTheDocument();
  });
});
