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
  it("renders the hero scene and the feature-grid scroll spacer for every device", () => {
    const { container } = render(<MarketingPage />);
    expect(screen.getByTestId("scroll-hero-scene")).toBeInTheDocument();
    const spacer = container.querySelector('[style*="720vh"]');
    expect(spacer).not.toBeNull();
  });

  it("renders the hero heading", () => {
    render(<MarketingPage />);
    expect(screen.getByRole("heading", { name: /Study smarter with/ })).toBeInTheDocument();
  });
});
