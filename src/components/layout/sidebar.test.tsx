import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { Sidebar } from "./sidebar";

vi.mock("next/navigation", () => ({
  usePathname: () => "/notes",
}));

describe("Sidebar", () => {
  it("renders links to every core section", () => {
    render(<Sidebar />);
    ["Dashboard", "Notes", "Chat", "Summaries", "Quizzes", "Analytics"].forEach(
      (label) => {
        expect(screen.getByRole("link", { name: label })).toBeInTheDocument();
      }
    );
  });

  it("marks the link matching the current route as active", () => {
    render(<Sidebar />);
    expect(screen.getByRole("link", { name: "Notes" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Chat" })).not.toHaveAttribute("aria-current");
  });

  it("renders the Studify wordmark linking to the dashboard", () => {
    render(<Sidebar />);
    expect(screen.getByRole("link", { name: "Studify" })).toHaveAttribute("href", "/dashboard");
  });
});
