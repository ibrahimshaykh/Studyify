import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { magneticOffset, Sidebar } from "./sidebar";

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

describe("magneticOffset", () => {
  it("returns zero pull when the cursor is exactly at the item center", () => {
    expect(magneticOffset(0, 0, 100, 5)).toEqual({ x: 0, y: 0 });
  });

  it("returns zero pull at or beyond the proximity radius", () => {
    expect(magneticOffset(100, 0, 100, 5)).toEqual({ x: 0, y: 0 });
    expect(magneticOffset(300, 40, 100, 5)).toEqual({ x: 0, y: 0 });
  });

  it("peaks at maxPull halfway out, pointing toward the cursor", () => {
    const { x, y } = magneticOffset(50, 0, 100, 5);
    expect(x).toBeCloseTo(5);
    expect(y).toBeCloseTo(0);
  });

  it("pulls toward the cursor on both axes", () => {
    const { x, y } = magneticOffset(-30, 40, 100, 5);
    expect(x).toBeLessThan(0);
    expect(y).toBeGreaterThan(0);
  });
});
