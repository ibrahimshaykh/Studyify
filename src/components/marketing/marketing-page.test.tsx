import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import MarketingPage from "./marketing-page";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

vi.mock("@/components/marketing/scroll-hero-scene", () => ({
  ScrollHeroScene: () => <div data-testid="scroll-hero-scene" />,
}));

describe("MarketingPage", () => {
  it("renders the hero scene and the feature cards for every device", () => {
    render(<MarketingPage />);
    expect(screen.getByTestId("scroll-hero-scene")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "AI-grounded chat" })).toBeInTheDocument();
  });

  it("renders the hero heading", () => {
    render(<MarketingPage />);
    expect(screen.getByRole("heading", { name: /Study smarter with/ })).toBeInTheDocument();
  });
});
