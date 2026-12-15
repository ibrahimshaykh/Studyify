import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import type { ModelUsage } from "@/lib/usage/types";
import { UsageMeter, useChatUsage } from "./usage-meter";

const LOCALE = "en-US";
const TZ = "Asia/Karachi";
const RESET = "2026-12-15T19:00:00.000Z"; // 12:00 AM in Karachi
const norm = (s: string | null | undefined) => (s ?? "").replace(/[  ]/g, " ");

const fast = (used: number, allowance = 50_000): ModelUsage => ({
  modelId: "qwen-3.8-27b",
  label: "Qwen (fast responses)",
  used,
  allowance,
  resetAt: RESET,
});
const deep = (used: number, allowance = 25_000): ModelUsage => ({
  modelId: "gpt-oss-120b",
  label: "GPT (deeper analysis)",
  used,
  allowance,
  resetAt: RESET,
});

describe("UsageMeter", () => {
  it("shows the selected model's usage of its computed allowance today and the local reset", () => {
    render(<UsageMeter models={[fast(12_400), deep(0)]} modelId="qwen-3.8-27b" timeZone={TZ} locale={LOCALE} />);
    expect(norm(screen.getByTestId("usage-meter-text").textContent)).toBe(
      "Qwen (fast responses): 12,400 of 50,000 tokens used today · resets at 12:00 AM",
    );
  });

  it("is a progressbar with aria values (capped at the allowance)", () => {
    const { rerender } = render(<UsageMeter models={[fast(12_400), deep(0)]} modelId="qwen-3.8-27b" timeZone={TZ} locale={LOCALE} />);
    const bar = screen.getByRole("progressbar", { name: "Qwen (fast responses) tokens used today" });
    expect(bar).toHaveAttribute("aria-valuemin", "0");
    expect(bar).toHaveAttribute("aria-valuemax", "50000");
    expect(bar).toHaveAttribute("aria-valuenow", "12400");
    rerender(<UsageMeter models={[fast(60_000), deep(0)]} modelId="qwen-3.8-27b" timeZone={TZ} locale={LOCALE} />);
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "50000");
  });

  it("colours: normal under 80 %, amber from 80 %, red at 100 %", () => {
    const level = (used: number) => {
      const { unmount } = render(<UsageMeter models={[fast(used), deep(0)]} modelId="qwen-3.8-27b" timeZone={TZ} locale={LOCALE} />);
      const fill = screen.getByTestId("usage-meter-fill");
      const out = { level: fill.dataset.level, className: fill.className, width: fill.style.width };
      unmount();
      return out;
    };
    expect(level(39_999)).toMatchObject({ level: "ok", width: "79.998%" });
    expect(level(40_000).level).toBe("warn");
    expect(level(40_000).className).toMatch(/amber/);
    expect(level(50_000).level).toBe("full");
    expect(level(50_000).className).toMatch(/red/);
    expect(level(75_000).width).toBe("100%");
  });

  it("follows the selected model", () => {
    render(<UsageMeter models={[fast(12_400), deep(2_000)]} modelId="gpt-oss-120b" timeZone={TZ} locale={LOCALE} />);
    expect(norm(screen.getByTestId("usage-meter-text").textContent)).toBe(
      "GPT (deeper analysis): 2,000 of 25,000 tokens used today · resets at 12:00 AM",
    );
  });

  it("a details toggle lists both models", () => {
    render(<UsageMeter models={[fast(12_400), deep(2_000)]} modelId="qwen-3.8-27b" timeZone={TZ} locale={LOCALE} />);
    const toggle = screen.getByRole("button", { name: "Usage for both models" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    const items = screen.getAllByRole("listitem").map((li) => norm(li.textContent));
    expect(items).toEqual([
      "Qwen (fast responses): 12,400 of 50,000 tokens",
      "GPT (deeper analysis): 2,000 of 25,000 tokens",
    ]);
  });

  it("renders nothing until the usage is known", () => {
    const { container } = render(<UsageMeter models={null} modelId="qwen-3.8-27b" />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe("useChatUsage", () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  const ok = (models: ModelUsage[]) => ({ ok: true, json: async () => ({ models }) });

  it("loads on mount with the browser's time zone", async () => {
    fetchMock.mockResolvedValue(ok([fast(100), deep(0)]));
    const { result } = renderHook(() => useChatUsage());
    await waitFor(() => expect(result.current.models).toEqual([fast(100), deep(0)]));
    const url = String(fetchMock.mock.calls[0][0]);
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    expect(url).toBe(`/api/chat/usage?timeZone=${encodeURIComponent(zone)}`);
  });

  it("apply() updates one model from a data-usage part", async () => {
    fetchMock.mockResolvedValue(ok([fast(100), deep(0)]));
    const { result } = renderHook(() => useChatUsage());
    await waitFor(() => expect(result.current.models).not.toBeNull());
    act(() => result.current.apply(deep(3_000)));
    expect(result.current.models).toEqual([fast(100), deep(3_000)]);
  });

  it("ignores a failed or malformed load", async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, json: async () => ({}) });
    const { result } = renderHook(() => useChatUsage());
    await act(async () => {});
    expect(result.current.models).toBeNull();
  });

  it("reloads right after the reset time", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    vi.setSystemTime(new Date("2026-12-15T18:59:00Z"));
    fetchMock.mockResolvedValue(ok([fast(50_000), deep(0)]));
    renderHook(() => useChatUsage());
    await act(async () => {});
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await act(async () => {
      vi.advanceTimersByTime(61_000);
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
