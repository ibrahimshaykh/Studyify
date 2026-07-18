import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { ChatInput } from "./chat-input";

const models = [
  { id: "llama-3.1-8b-instant", label: "Llama 3.1 8B" },
  { id: "llama-3.3-70b-versatile", label: "Llama 3.3 70B" },
];

function renderInput(overrides: Partial<Parameters<typeof ChatInput>[0]> = {}) {
  const props = {
    onSend: vi.fn(),
    disabled: false,
    models,
    selectedModel: models[0].id,
    onModelChange: vi.fn(),
    ...overrides,
  };
  render(<ChatInput {...props} />);
  return props;
}

describe("ChatInput", () => {
  it("sends the typed message and calls onSend", () => {
    const { onSend } = renderInput();
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Hello" } });
    fireEvent.click(screen.getByRole("button", { name: /send/i }));
    expect(onSend).toHaveBeenCalledWith("Hello");
  });

  it("does not call onSend for empty or whitespace-only input", () => {
    const { onSend } = renderInput();
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "   " } });
    fireEvent.click(screen.getByRole("button", { name: /send/i }));
    expect(onSend).not.toHaveBeenCalled();
  });

  it("disables the send button and model picker while disabled", () => {
    renderInput({ disabled: true });
    expect(screen.getByRole("button", { name: /send/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Model" })).toBeDisabled();
  });

  it("shows the selected model on the picker and lists every model when opened", () => {
    renderInput({ selectedModel: "llama-3.3-70b-versatile" });
    const trigger = screen.getByRole("button", { name: "Model" });
    expect(trigger).toHaveTextContent("Llama 3.3 70B");

    fireEvent.click(trigger);
    expect(screen.getByRole("listbox")).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Llama 3.1 8B" })).toBeInTheDocument();
    const selected = screen.getByRole("option", { name: "Llama 3.3 70B" });
    expect(selected).toHaveAttribute("aria-selected", "true");
  });

  it("calls onModelChange and closes the list when a model is picked", () => {
    const { onModelChange } = renderInput();
    fireEvent.click(screen.getByRole("button", { name: "Model" }));
    fireEvent.click(screen.getByRole("option", { name: "Llama 3.3 70B" }));
    expect(onModelChange).toHaveBeenCalledWith("llama-3.3-70b-versatile");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("closes the list on Escape without changing the model", () => {
    const { onModelChange } = renderInput();
    fireEvent.click(screen.getByRole("button", { name: "Model" }));
    expect(screen.getByRole("listbox")).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(onModelChange).not.toHaveBeenCalled();
  });
});
