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

  it("shows source chips when the answer was grounded in notes", () => {
    render(
      <ChatMessage
        message={{
          role: "assistant",
          content: "Grounded answer.",
          sources: [{ noteId: "n1", noteName: "Biology Lecture 1" }],
        }}
      />
    );
    expect(screen.getByText("Biology Lecture 1")).toBeInTheDocument();
  });

  it("shows a typing indicator instead of content while pending", () => {
    render(<ChatMessage message={{ role: "assistant", content: "", pending: true }} />);
    expect(screen.queryByText("Photosynthesis is...")).not.toBeInTheDocument();
  });
});
