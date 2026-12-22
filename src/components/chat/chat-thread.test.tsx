import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import type { StudyifyUIMessage } from "@/lib/chat/ui-message";
import { ChatThread } from "./chat-thread";

const user = (id: string, text: string): StudyifyUIMessage => ({ id, role: "user", parts: [{ type: "text", text }] });
const bot = (id: string, text: string): StudyifyUIMessage => ({ id, role: "assistant", parts: [{ type: "text", text }] });

type Props = Parameters<typeof ChatThread>[0];
const base: Props = { messages: [user("u1", "Hi"), bot("a1", "Hello!")], status: "ready", errorText: null, onRetry: () => {} };

/** jsdom has no layout: give the log fixed scroll metrics. */
function withScrollMetrics(el: HTMLElement, scrollHeight: number, clientHeight: number) {
  Object.defineProperty(el, "scrollHeight", { configurable: true, get: () => scrollHeight });
  Object.defineProperty(el, "clientHeight", { configurable: true, get: () => clientHeight });
}

describe("ChatThread", () => {
  it("is a polite live log of dir=auto bubbles", () => {
    render(<ChatThread {...base} />);
    const log = screen.getByRole("log");
    expect(log).toHaveAttribute("aria-live", "polite");
    expect(screen.getByText("Hi").closest("[dir]")).toHaveAttribute("dir", "auto");
    expect(screen.getByText("Hello!").closest("[dir]")).toHaveAttribute("dir", "auto");
  });

  it("marks the log busy while a reply streams", () => {
    const { rerender } = render(<ChatThread {...base} status="streaming" />);
    expect(screen.getByRole("log")).toHaveAttribute("aria-busy", "true");
    rerender(<ChatThread {...base} status="ready" />);
    expect(screen.getByRole("log")).toHaveAttribute("aria-busy", "false");
  });

  it("shows a thinking indicator while submitted", () => {
    render(<ChatThread {...base} messages={[user("u1", "Hi")]} status="submitted" />);
    expect(screen.getByRole("status", { name: /thinking/i })).toBeInTheDocument();
  });

  it("shows the error banner with Retry calling onRetry", () => {
    const onRetry = vi.fn();
    render(<ChatThread {...base} status="error" errorText="Too many messages. Please wait a few minutes and try again." onRetry={onRetry} />);
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Too many messages. Please wait a few minutes and try again.");
    fireEvent.click(screen.getByRole("button", { name: /retry/i }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("a limit notice replaces the error banner", () => {
    render(
      <ChatThread
        {...base}
        status="error"
        errorText="Limit reached."
        limitNotice={<div role="status">Limit reached for Qwen (fast responses).</div>}
      />,
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Limit reached for Qwen (fast responses).");
  });

  it("has no error banner when there is no error", () => {
    render(<ChatThread {...base} />);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("shows skeletons while a conversation loads and an empty-state hint for a new chat", () => {
    const { rerender } = render(<ChatThread {...base} messages={[]} loading />);
    expect(screen.getByRole("log")).toHaveAttribute("aria-busy", "true");
    expect(screen.getByTestId("thread-skeleton")).toBeInTheDocument();
    rerender(<ChatThread {...base} messages={[]} />);
    expect(screen.getByText(/ask anything about your notes/i)).toBeInTheDocument();
  });

  it("auto-scrolls to the newest message, pauses when the user scrolls up, resumes at the bottom", () => {
    const { rerender } = render(<ChatThread {...base} status="streaming" />);
    const log = screen.getByRole("log");
    withScrollMetrics(log, 1000, 200);

    rerender(<ChatThread {...base} messages={[...base.messages, bot("a2", "more")]} status="streaming" />);
    expect(log.scrollTop).toBe(1000);

    // user scrolls up: following stops
    log.scrollTop = 100;
    fireEvent.scroll(log);
    withScrollMetrics(log, 1400, 200);
    rerender(<ChatThread {...base} messages={[...base.messages, bot("a2", "more and more")]} status="streaming" />);
    expect(log.scrollTop).toBe(100);
    const jump = screen.getByRole("button", { name: /jump to latest/i });

    // back at the bottom: following resumes
    log.scrollTop = 1200;
    fireEvent.scroll(log);
    expect(screen.queryByRole("button", { name: /jump to latest/i })).not.toBeInTheDocument();
    withScrollMetrics(log, 1800, 200);
    rerender(<ChatThread {...base} messages={[...base.messages, bot("a2", "more and more and more")]} status="streaming" />);
    expect(log.scrollTop).toBe(1800);
    expect(jump).not.toBeInTheDocument();
  });

  it("Jump to latest scrolls down and resumes following", () => {
    const { rerender } = render(<ChatThread {...base} />);
    const log = screen.getByRole("log");
    withScrollMetrics(log, 1000, 200);
    log.scrollTop = 0;
    fireEvent.scroll(log);
    fireEvent.click(screen.getByRole("button", { name: /jump to latest/i }));
    expect(log.scrollTop).toBe(1000);
    withScrollMetrics(log, 1500, 200);
    rerender(<ChatThread {...base} messages={[...base.messages, bot("a2", "next")]} />);
    expect(log.scrollTop).toBe(1500);
  });
});
