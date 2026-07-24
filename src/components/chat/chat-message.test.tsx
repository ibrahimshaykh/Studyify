import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { ChatMessage } from "./chat-message";

describe("ChatMessage", () => {
  it("renders assistant content normally when there is no error", () => {
    render(<ChatMessage message={{ role: "assistant", content: "Photosynthesis is..." }} />);
    const bubble = screen.getByText("Photosynthesis is...");
    expect(bubble.className).not.toContain("text-destructive");
  });

  it("visually distinguishes error messages", () => {
    render(<ChatMessage message={{ role: "assistant", content: "The AI request failed.", isError: true }} />);
    const bubble = screen.getByText("The AI request failed.");
    expect(bubble.className).toContain("text-destructive");
  });

  it("tells the user when no matching notes were found for the question", () => {
    render(
      <ChatMessage
        message={{ role: "assistant", content: "General answer here.", noNotesMatched: true }}
      />
    );
    expect(screen.getByText(/No closely matching notes found/i)).toBeInTheDocument();
  });

  it("does not show the no-match note when the answer was grounded in sources", () => {
    render(
      <ChatMessage
        message={{
          role: "assistant",
          content: "Grounded answer.",
          sources: [{ noteId: "n1", noteName: "Biology Lecture 1" }],
        }}
      />
    );
    expect(screen.queryByText(/No closely matching notes found/i)).not.toBeInTheDocument();
  });
});
