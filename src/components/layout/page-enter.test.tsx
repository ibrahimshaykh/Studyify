import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { PageEnter } from "./page-enter";

vi.mock("next/navigation", () => ({
  usePathname: () => "/notes",
}));

describe("PageEnter", () => {
  it("renders its children", () => {
    render(
      <PageEnter>
        <p>page content</p>
      </PageEnter>,
    );
    expect(screen.getByText("page content")).toBeInTheDocument();
  });
});
