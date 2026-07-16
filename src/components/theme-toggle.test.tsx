import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ThemeToggle } from "./theme-toggle";
import { ThemeProvider } from "./providers/theme-provider";

describe("ThemeToggle", () => {
  it("toggles the theme when clicked", () => {
    render(
      <ThemeProvider attribute="class" defaultTheme="dark" enableSystem={false}>
        <ThemeToggle />
      </ThemeProvider>
    );
    const button = screen.getByRole("button", { name: /toggle theme/i });
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    fireEvent.click(button);
    expect(document.documentElement.classList.contains("dark")).toBe(false);
    expect(document.documentElement.classList.contains("light")).toBe(true);
  });

  it("disables the button while a view transition is in progress, then re-enables it", async () => {
    let resolveTransition: () => void = () => {};
    const finished = new Promise<void>((resolve) => {
      resolveTransition = resolve;
    });
    const startViewTransition = vi.fn().mockReturnValue({ finished });
    // @ts-expect-error - jsdom doesn't define this; we're polyfilling it for the test
    document.startViewTransition = startViewTransition;

    render(
      <ThemeProvider attribute="class" defaultTheme="dark" enableSystem={false}>
        <ThemeToggle />
      </ThemeProvider>
    );
    const button = screen.getByRole("button");

    await userEvent.click(button);
    expect(startViewTransition).toHaveBeenCalledTimes(1);
    expect(button).toBeDisabled();

    resolveTransition();
    await waitFor(() => expect(button).not.toBeDisabled());

    // @ts-expect-error - cleanup the polyfill
    delete document.startViewTransition;
  });

  it("falls back to an instant toggle when the View Transitions API is unavailable", async () => {
    // @ts-expect-error - ensure it's absent for this case
    delete document.startViewTransition;
    render(
      <ThemeProvider attribute="class" defaultTheme="dark" enableSystem={false}>
        <ThemeToggle />
      </ThemeProvider>
    );
    const button = screen.getByRole("button");
    await userEvent.click(button);
    expect(button).not.toBeDisabled();
  });
});
