import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { ChatInput } from "./chat-input";

const models = [
  { id: "llama-3.1-8b-instant", label: "Llama 3.1 8B" },
  { id: "llama-3.3-70b-versatile", label: "Llama 3.3 70B" },
];

describe("ChatInput", () => {
  it("sends the typed message and calls onSend", () => {
    const onSend = vi.fn();
    render(
      <ChatInput
        onSend={onSend}
        disabled={false}
        models={models}
        selectedModel={models[0].id}
        onModelChange={vi.fn()}
      />
    );
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Hello" } });
    fireEvent.click(screen.getByRole("button", { name: /send/i }));
    expect(onSend).toHaveBeenCalledWith("Hello");
  });

  it("renders every model as an option and shows the selected one", () => {
    render(
      <ChatInput
        onSend={vi.fn()}
        disabled={false}
        models={models}
        selectedModel="llama-3.3-70b-versatile"
        onModelChange={vi.fn()}
      />
    );
    const select = screen.getByLabelText("Model") as HTMLSelectElement;
    expect(select.value).toBe("llama-3.3-70b-versatile");
    expect(screen.getByRole("option", { name: "Llama 3.1 8B" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Llama 3.3 70B" })).toBeInTheDocument();
  });

  it("calls onModelChange when a different model is picked", () => {
    const onModelChange = vi.fn();
    render(
      <ChatInput
        onSend={vi.fn()}
        disabled={false}
        models={models}
        selectedModel={models[0].id}
        onModelChange={onModelChange}
      />
    );
    fireEvent.change(screen.getByLabelText("Model"), {
      target: { value: "llama-3.3-70b-versatile" },
    });
    expect(onModelChange).toHaveBeenCalledWith("llama-3.3-70b-versatile");
  });
});
