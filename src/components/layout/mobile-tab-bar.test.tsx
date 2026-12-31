import { describe, it, expect, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { MobileTabBar } from "./mobile-tab-bar";

vi.mock("next/navigation", () => ({
  usePathname: () => "/chat",
}));

describe("MobileTabBar", () => {
  it("links every core section, each with a visible label", () => {
    render(<MobileTabBar />);
    const nav = screen.getByRole("navigation", { name: "Main navigation" });
    const expected = [
      ["Dashboard", "/dashboard"],
      ["Notes", "/notes"],
      ["Chat", "/chat"],
      ["Summaries", "/summaries"],
      ["Quizzes", "/quizzes"],
      ["Analytics", "/analytics"],
    ];
    for (const [label, href] of expected) {
      const link = within(nav).getByRole("link", { name: label });
      expect(link).toHaveAttribute("href", href);
      expect(link).toHaveTextContent(label);
    }
  });

  it("marks the current section", () => {
    render(<MobileTabBar />);
    expect(screen.getByRole("link", { name: "Chat" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Notes" })).not.toHaveAttribute("aria-current");
  });

  it("only shows below the md breakpoint, where the sidebar rail is hidden", () => {
    render(<MobileTabBar />);
    expect(screen.getByRole("navigation", { name: "Main navigation" })).toHaveClass("md:hidden");
  });
});
