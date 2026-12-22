import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, render, screen, fireEvent } from "@testing-library/react";
import { LimitNotice, formatResetTime, formatRelativeWait, limitFromErrorBody, type LimitInfo } from "./limit-notice";

// Times are formatted in an explicit zone and locale; ICU may put a narrow no-break space before AM/PM.
const TZ = "UTC";
const LOCALE = "en-US";
const norm = (s: string | null | undefined) => (s ?? "").replace(/[\u202f\u00a0]/g, " ");
const NOW = new Date("2026-12-12T15:00:00Z"); // a Saturday
const inMs = (ms: number) => new Date(NOW.getTime() + ms).toISOString();

const qwenLimit = (resetAt?: string): LimitInfo => ({
  scope: "model",
  modelId: "qwen-3.8-27b",
  modelLabel: "Qwen (fast responses)",
  resetAt,
});

const statusText = () => norm(screen.getByRole("status").textContent);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

describe("formatResetTime / formatRelativeWait", () => {
  it("same day: the local time only", () => {
    expect(norm(formatResetTime(Date.parse("2026-12-12T16:12:00Z"), NOW.getTime(), TZ, LOCALE))).toBe("4:12 PM");
  });

  it("next local day: adds tomorrow; later: the weekday", () => {
    const late = Date.parse("2026-12-12T23:50:00Z");
    expect(norm(formatResetTime(Date.parse("2026-12-13T00:20:00Z"), late, TZ, LOCALE))).toBe("12:20 AM tomorrow");
    expect(norm(formatResetTime(Date.parse("2026-12-14T09:00:00Z"), NOW.getTime(), TZ, LOCALE))).toBe("Monday 9:00 AM");
  });

  it("the day is the zone's local day, not UTC's", () => {
    // 15:00Z = 07:00 in Los Angeles; 23:30Z is still the same LA day
    expect(norm(formatResetTime(Date.parse("2026-12-12T23:30:00Z"), NOW.getTime(), "America/Los_Angeles", LOCALE))).toBe("3:30 PM");
    expect(norm(formatResetTime(Date.parse("2026-12-13T08:30:00Z"), NOW.getTime(), "America/Los_Angeles", LOCALE))).toBe("12:30 AM tomorrow");
  });

  it("relative wording: seconds under a minute, minutes, then hours", () => {
    expect(formatRelativeWait(45_000, LOCALE)).toBe("in 45 seconds");
    expect(formatRelativeWait(400, LOCALE)).toBe("in 1 second");
    expect(formatRelativeWait(179_560, LOCALE)).toBe("in 3 minutes");
    expect(formatRelativeWait(72 * 60_000, LOCALE)).toBe("in 72 minutes");
    expect(formatRelativeWait(8 * 3_600_000, LOCALE)).toBe("in 8 hours");
  });
});

describe("LimitNotice", () => {
  it("model scope: label, local reset time and relative wait, as a status", () => {
    render(<LimitNotice limit={qwenLimit("2026-12-12T16:12:00.000Z")} timeZone={TZ} locale={LOCALE} />);
    expect(statusText()).toContain("Limit reached for Qwen (fast responses). Try again after 4:12 PM (in 72 minutes).");
  });

  it("tomorrow", () => {
    vi.setSystemTime(new Date("2026-12-12T23:50:00Z"));
    render(<LimitNotice limit={qwenLimit("2026-12-13T00:20:00.000Z")} timeZone={TZ} locale={LOCALE} />);
    expect(statusText()).toContain("Try again after 12:20 AM tomorrow (in 30 minutes).");
  });

  it("under a minute: counts down every second", () => {
    render(<LimitNotice limit={qwenLimit(inMs(45_000))} timeZone={TZ} locale={LOCALE} />);
    expect(statusText()).toContain("(in 45 seconds)");
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(statusText()).toContain("(in 44 seconds)");
  });

  it("over two minutes: the countdown ticks every 30 s", () => {
    render(<LimitNotice limit={qwenLimit(inMs(10 * 60_000))} timeZone={TZ} locale={LOCALE} />);
    expect(statusText()).toContain("(in 10 minutes)");
    act(() => {
      vi.advanceTimersByTime(29_000);
    });
    expect(statusText()).toContain("(in 10 minutes)");
    act(() => {
      vi.advanceTimersByTime(91_000); // 2 min in
    });
    expect(statusText()).toContain("(in 8 minutes)");
  });

  it("Retry is disabled until the reset, then enabled (never auto-resent)", () => {
    const onRetry = vi.fn();
    render(<LimitNotice limit={qwenLimit(inMs(90_000))} onRetry={onRetry} timeZone={TZ} locale={LOCALE} />);
    const retry = screen.getByRole("button", { name: "Retry" });
    expect(retry).toBeDisabled();
    act(() => {
      vi.advanceTimersByTime(89_000);
    });
    expect(retry).toBeDisabled();
    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(retry).toBeEnabled();
    expect(statusText()).toContain("You can try again now.");
    expect(onRetry).not.toHaveBeenCalled();
    fireEvent.click(retry);
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("retryNow (another model is selected) enables Retry at once", () => {
    render(<LimitNotice limit={qwenLimit(inMs(90_000))} onRetry={() => {}} retryNow timeZone={TZ} locale={LOCALE} />);
    expect(screen.getByRole("button", { name: "Retry" })).toBeEnabled();
  });

  it("offers the other model, which has its own limit", () => {
    const onSelect = vi.fn();
    render(
      <LimitNotice
        limit={qwenLimit(inMs(90_000))}
        switchTo={{ label: "GPT (deeper analysis)", onSelect }}
        timeZone={TZ} locale={LOCALE}
      />,
    );
    expect(statusText()).toContain("Or switch to GPT (deeper analysis) \u2014 it has its own limit.");
    fireEvent.click(screen.getByRole("button", { name: "switch to GPT (deeper analysis)" }));
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it("no reset info: the fallback text, Retry enabled", () => {
    render(<LimitNotice limit={qwenLimit()} onRetry={() => {}} timeZone={TZ} locale={LOCALE} />);
    expect(statusText()).toContain("Limit reached. Try again in a minute.");
    expect(screen.getByRole("button", { name: "Retry" })).toBeEnabled();
  });

  it("user scope (app limit): the server's sentence, then the time", () => {
    render(
      <LimitNotice
        limit={{ scope: "user", message: "You've sent a lot of messages.", resetAt: "2026-12-12T15:04:00.000Z" }}
        timeZone={TZ} locale={LOCALE}
      />,
    );
    expect(statusText()).toContain("You've sent a lot of messages. Try again after 3:04 PM (in 4 minutes).");
  });

  it("search scope: search paused until the time; the answer uses general knowledge", () => {
    render(<LimitNotice limit={{ scope: "search", resetAt: "2026-12-12T15:05:00.000Z" }} timeZone={TZ} locale={LOCALE} />);
    expect(statusText()).toBe(
      "Searching your notes is paused (limit reached) until 3:05 PM. This answer uses general knowledge, not your notes.",
    );
  });
});

describe("LimitNotice allowance scope", () => {
  // 15:00Z now; the student's local midnight (Karachi, UTC+5) is 19:00Z.
  const allowance = (resetAt = "2026-12-12T19:00:00.000Z"): LimitInfo => ({
    scope: "allowance",
    modelId: "qwen-3.8-27b",
    modelLabel: "Qwen (fast responses)",
    resetAt,
  });

  it("says today's allowance is used and when it resets, in local time", () => {
    render(<LimitNotice limit={allowance()} timeZone="Asia/Karachi" locale={LOCALE} />);
    expect(statusText()).toBe("You've used today's allowance for Qwen (fast responses). It resets at 12:00 AM.");
  });

  it("offers the other model when it still has allowance left", () => {
    const onSelect = vi.fn();
    render(
      <LimitNotice
        limit={allowance()}
        switchTo={{ label: "GPT (deeper analysis)", onSelect }}
        timeZone="Asia/Karachi"
        locale={LOCALE}
      />,
    );
    expect(statusText()).toContain("Or switch to GPT (deeper analysis) \u2014 it still has allowance left today.");
    fireEvent.click(screen.getByRole("button", { name: "switch to GPT (deeper analysis)" }));
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it("once the reset has passed: says so", () => {
    render(<LimitNotice limit={allowance(inMs(1000))} timeZone="Asia/Karachi" locale={LOCALE} />);
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(statusText()).toBe("Your allowance for Qwen (fast responses) has reset. You can try again now.");
  });
});

describe("limitFromErrorBody", () => {
  it("reads an ALLOWANCE_REACHED body as the allowance scope", () => {
    expect(
      limitFromErrorBody({
        error: {
          code: "ALLOWANCE_REACHED",
          message: "You've used today's allowance for Qwen (fast responses).",
          modelId: "qwen-3.8-27b",
          modelLabel: "Qwen (fast responses)",
          used: 50_100,
          allowance: 50_000,
          resetAt: "2026-12-12T19:00:00.000Z",
          retryAfterSeconds: 14_400,
        },
      }),
    ).toEqual({
      scope: "allowance",
      modelId: "qwen-3.8-27b",
      modelLabel: "Qwen (fast responses)",
      used: 50_100,
      allowance: 50_000,
      resetAt: "2026-12-12T19:00:00.000Z",
    });
    // An unknown model id is dropped rather than trusted.
    expect(limitFromErrorBody({ error: { code: "ALLOWANCE_REACHED", modelId: "evil", resetAt: "x" } })).toEqual({ scope: "allowance" });
  });

  it("reads an app RATE_LIMITED body; anything else is null", () => {
    expect(
      limitFromErrorBody({ error: { code: "RATE_LIMITED", message: "You've added a lot of links.", retryAfterSeconds: 60, resetAt: "2026-12-12T15:01:00.000Z" } }),
    ).toEqual({ scope: "user", message: "You've added a lot of links.", resetAt: "2026-12-12T15:01:00.000Z" });
    expect(limitFromErrorBody({ error: { code: "RATE_LIMITED", message: "Slow down.", resetAt: "garbage" } })).toEqual({
      scope: "user",
      message: "Slow down.",
    });
    expect(limitFromErrorBody({ error: { code: "INVALID_BODY", message: "x" } })).toBeNull();
    expect(limitFromErrorBody(null)).toBeNull();
    expect(limitFromErrorBody("<html>")).toBeNull();
  });
});
