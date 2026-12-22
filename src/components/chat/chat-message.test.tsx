import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import type { StudyifyUIMessage } from "@/lib/chat/ui-message";
import type { Citation } from "@/lib/rag/types";
import { ChatMessage } from "./chat-message";

const CITE: Citation = { id: "S1", noteId: "507f1f77bcf86cd799439012", sourceName: "Biology", locLabel: "p. 4", snippet: "s", score: 0.9 };

function assistant(parts: StudyifyUIMessage["parts"], metadata?: StudyifyUIMessage["metadata"]): StudyifyUIMessage {
  return { id: "a1", role: "assistant", parts, ...(metadata ? { metadata } : {}) };
}

describe("ChatMessage: search paused by a limit", () => {
  it("shows a small notice above the answer that it does not use the notes", () => {
    render(
      <ChatMessage
        message={assistant([
          { type: "data-citations", data: [] },
          { type: "data-rate-limit", data: { scope: "search", retryAfterSeconds: 30, resetAt: new Date(Date.now() + 30_000).toISOString() } },
          { type: "text", text: "Mitosis is cell division." },
        ])}
      />,
    );
    const notice = screen.getByRole("status");
    expect(notice).toHaveTextContent(/^Searching your notes is paused \(limit reached\) until .+\. This answer uses general knowledge, not your notes\.$/);
    const answer = screen.getByText("Mitosis is cell division.");
    expect(notice.compareDocumentPosition(answer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("no notice without the part, nor before the first token", () => {
    const { rerender } = render(<ChatMessage message={assistant([{ type: "text", text: "Hi" }])} />);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    rerender(<ChatMessage message={assistant([{ type: "data-rate-limit", data: { scope: "search" } }])} />);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });
});

describe("ChatMessage", () => {
  it("renders user text in a dir=auto bubble", () => {
    render(<ChatMessage message={{ id: "u1", role: "user", parts: [{ type: "text", text: "\u0645\u0631\u062d\u0628\u0627 hello" }] }} />);
    const bubble = screen.getByText("\u0645\u0631\u062d\u0628\u0627 hello");
    expect(bubble.closest("[dir]")).toHaveAttribute("dir", "auto");
  });

  it("renders assistant text with citation badges and a sources row from the data-citations part", () => {
    render(
      <ChatMessage
        message={assistant([
          { type: "data-conversation", data: { conversationId: "c1", title: "t" } },
          { type: "data-citations", data: [CITE] },
          { type: "text", text: "Mitosis is division [S1]." },
        ])}
      />,
    );
    expect(screen.getByRole("link", { name: /S1/ })).toHaveAttribute("href", `/notes?focus=${CITE.noteId}`);
    expect(screen.getByRole("list", { name: "Sources" })).toHaveTextContent("Biology \u00b7 p. 4");
    expect(screen.getByText(/Mitosis is division/).closest("[dir]")).toHaveAttribute("dir", "auto");
  });

  it("never renders reasoning parts", () => {
    render(
      <ChatMessage
        message={assistant([
          { type: "reasoning", text: "SECRET CHAIN OF THOUGHT", state: "done" },
          { type: "text", text: "Visible answer" },
        ])}
      />,
    );
    expect(screen.getByText("Visible answer")).toBeInTheDocument();
    expect(screen.queryByText(/SECRET CHAIN OF THOUGHT/)).not.toBeInTheDocument();
  });

  it("joins multiple text parts and leaves unknown [S9] as plain text", () => {
    const { container } = render(
      <ChatMessage message={assistant([{ type: "data-citations", data: [CITE] }, { type: "text", text: "One [S9] " }, { type: "text", text: "two." }])} />,
    );
    expect(container).toHaveTextContent("One [S9] two.");
    expect(screen.queryByRole("link", { name: /^Source S/ })).not.toBeInTheDocument(); // no inline badge
    expect(screen.getAllByRole("link")).toHaveLength(1); // only the sources-row entry
  });

  it("renders nothing for an assistant message without text yet", () => {
    const { container } = render(<ChatMessage message={assistant([{ type: "data-citations", data: [CITE] }])} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("marks a reply that was stopped early", () => {
    render(<ChatMessage message={assistant([{ type: "text", text: "Partial" }], { truncated: true })} />);
    expect(screen.getByText(/stopped early/i)).toBeInTheDocument();
  });

  it("renders the assistant's reply as Markdown, not raw syntax", () => {
    render(<ChatMessage message={assistant([{ type: "text", text: "## Mitosis\n\nIt has **four** phases." }])} />);
    expect(screen.getByRole("heading", { level: 2, name: "Mitosis" })).toBeInTheDocument();
    expect(screen.queryByText(/##/)).not.toBeInTheDocument();
    const bold = screen.getByText("four");
    expect(bold.tagName).toBe("STRONG");
  });

  it("renders a citation badge inside Markdown-formatted text", () => {
    render(
      <ChatMessage
        message={assistant([
          { type: "data-citations", data: [CITE] },
          { type: "text", text: "**Mitosis** splits the cell [S1]." },
        ])}
      />,
    );
    expect(screen.getByText("Mitosis").tagName).toBe("STRONG");
    expect(screen.getByRole("link", { name: /^Source S1/ })).toHaveAttribute("href", `/notes?focus=${CITE.noteId}`);
  });

  it("keeps the user's own text plain, without Markdown rendering", () => {
    render(<ChatMessage message={{ id: "u1", role: "user", parts: [{ type: "text", text: "is **this** bold?" }] }} />);
    expect(screen.getByText("is **this** bold?")).toBeInTheDocument();
    expect(screen.queryByText("this")).not.toBeInTheDocument();
  });
});
