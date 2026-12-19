import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import DashboardPage from "./page";

afterEach(() => vi.unstubAllGlobals());

// Production pass, 2026-12-20: the Notes card promised zip uploads, which the app refuses.
describe("Dashboard", () => {
  it("the Notes card names only the sources the app accepts", () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    render(<DashboardPage />);
    const blurb = screen.getByText(/Studify extracts and indexes the text/);
    expect(blurb.textContent).not.toMatch(/zip/i);
    expect(blurb.textContent).toMatch(/web pages/);
  });
});
