import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import MarketingPage from "./marketing-page";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

vi.mock("@/components/marketing/scroll-hero-scene", () => ({
  ScrollHeroScene: ({ onPerfDecline }: { onPerfDecline: () => void }) => (
    <button data-testid="scroll-hero-scene" onClick={onPerfDecline}>
      capable hero
    </button>
  ),
}));

vi.mock("@/components/marketing/low-power-hero-scene", () => ({
  LowPowerHeroScene: () => <div data-testid="low-power-hero-scene" />,
}));

const originalMatchMedia = window.matchMedia;
const originalHardwareConcurrency = navigator.hardwareConcurrency;

function mockNarrowViewport(matches: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: query === "(max-width: 767px)" && matches,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
}

describe("MarketingPage", () => {
  // useIsLowPowerDevice() also falls back to the static tier when
  // navigator.hardwareConcurrency <= 4 -- in jsdom this reflects the real
  // host machine's core count, not a browser default, so it varies by
  // machine. Pin it to a "capable" value so these tests exercise the
  // viewport dimension deterministically, independent of the host running
  // the suite.
  beforeEach(() => {
    Object.defineProperty(navigator, "hardwareConcurrency", {
      value: 8,
      configurable: true,
    });
  });

  afterEach(() => {
    window.matchMedia = originalMatchMedia;
    Object.defineProperty(navigator, "hardwareConcurrency", {
      value: originalHardwareConcurrency,
      configurable: true,
    });
  });

  it("renders the capable hero and the orbit scroll spacer on a wide device", () => {
    mockNarrowViewport(false);
    const { container } = render(<MarketingPage />);
    expect(screen.getByTestId("scroll-hero-scene")).toBeInTheDocument();
    expect(screen.queryByTestId("low-power-hero-scene")).not.toBeInTheDocument();
    const spacer = container.querySelector('[style*="720vh"]');
    expect(spacer).not.toBeNull();
  });

  it("renders the static low-power hero and feature grid on a narrow device", () => {
    mockNarrowViewport(true);
    render(<MarketingPage />);
    expect(screen.getByTestId("low-power-hero-scene")).toBeInTheDocument();
    expect(screen.queryByTestId("scroll-hero-scene")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "AI-grounded chat" })).toBeInTheDocument();
  });

  it("swaps permanently to the static tier once the capable scene reports a perf decline", async () => {
    mockNarrowViewport(false);
    const user = userEvent.setup();
    render(<MarketingPage />);
    expect(screen.getByTestId("scroll-hero-scene")).toBeInTheDocument();

    await user.click(screen.getByTestId("scroll-hero-scene"));

    expect(screen.getByTestId("low-power-hero-scene")).toBeInTheDocument();
    expect(screen.queryByTestId("scroll-hero-scene")).not.toBeInTheDocument();
  });
});
