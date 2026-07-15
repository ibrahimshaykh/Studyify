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
});
