import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import type { StudyifyUIMessage } from "@/lib/chat/ui-message";
import type { Citation } from "@/lib/rag/types";
import { ChatMessage } from "./chat-message";

const CITE: Citation = { id: "S1", noteId: "507f1f77bcf86cd799439012", sourceName: "Biology", locLabel: "p. 4", snippet: "s", score: 0.9 };

function assistant(parts: StudyifyUIMessage["parts"], metadata?: StudyifyUIMessage["metadata"]): StudyifyUIMessage {
  return { id: "a1", role: "assistant", parts, ...(metadata ? { metadata } : {}) };
}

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
});
