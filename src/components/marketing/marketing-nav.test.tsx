import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MarketingNav } from "./marketing-nav";

describe("MarketingNav", () => {
  it("links to sign-in and sign-up", () => {
    render(<MarketingNav />);
    expect(screen.getByRole("link", { name: /log in/i })).toHaveAttribute("href", "/sign-in");
    expect(screen.getByRole("link", { name: /sign up/i })).toHaveAttribute("href", "/sign-up");
  });

  it("renders the Studify wordmark linking home", () => {
    render(<MarketingNav />);
    expect(screen.getByRole("link", { name: "Studify" })).toHaveAttribute("href", "/");
  });
});
