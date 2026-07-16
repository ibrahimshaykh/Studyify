import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { FinalCta } from "./final-cta";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

describe("FinalCta", () => {
  it("renders the closing headline", () => {
    render(<FinalCta />);
    expect(screen.getByRole("heading", { name: /ready to study smarter/i })).toBeInTheDocument();
  });

  it("renders the sign-up call to action", () => {
    render(<FinalCta />);
    expect(screen.getByRole("button", { name: /get started for free/i })).toBeInTheDocument();
  });
});
