import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { ChatInput } from "./chat-input";

const models = [
  { id: "qwen-3.8-27b", label: "Qwen (fast responses)", description: "Quick answers for everyday questions" },
  { id: "gpt-oss-120b", label: "GPT (deeper analysis)", description: "Slower, more thorough explanations" },
];

type Props = Parameters<typeof ChatInput>[0];

function props(overrides: Partial<Props> = {}): Props {
  return {
    onSend: vi.fn(),
    onStop: vi.fn(),
    busy: false,
    models,
    selectedModel: models[0].id,
    onModelChange: vi.fn(),
    ...overrides,
  };
}

function renderInput(overrides: Partial<Props> = {}) {
  const p = props(overrides);
  const utils = render(<ChatInput {...p} />);
  return { ...p, ...utils };
}

describe("ChatInput", () => {
  it("shows the plain-language label, never the technical id, before the model list loads", () => {
    renderInput({ models: [] });
    expect(screen.getByText("Qwen (fast responses)")).toBeInTheDocument();
    expect(screen.queryByText(/qwen-3\.8-27b/)).not.toBeInTheDocument();
  });

  it("sends the typed message and calls onSend", () => {
    const { onSend } = renderInput();
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Hello" } });
    fireEvent.click(screen.getByRole("button", { name: /send/i }));
    expect(onSend).toHaveBeenCalledWith("Hello");
    expect(screen.getByLabelText("Message")).toHaveValue("");
  });

  it("sends on Enter but not Shift+Enter", () => {
    const { onSend } = renderInput();
    const box = screen.getByLabelText("Message");
    fireEvent.change(box, { target: { value: "Hi" } });
    fireEvent.keyDown(box, { key: "Enter", shiftKey: true });
    expect(onSend).not.toHaveBeenCalled();
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onSend).toHaveBeenCalledWith("Hi");
  });

  it("does not call onSend for empty or whitespace-only input", () => {
    const { onSend } = renderInput();
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "   " } });
    fireEvent.click(screen.getByRole("button", { name: /send/i }));
    expect(onSend).not.toHaveBeenCalled();
  });

  it("while busy: shows Stop (calls onStop) instead of Send, disables the input and model picker", () => {
    const { onStop } = renderInput({ busy: true });
    expect(screen.queryByRole("button", { name: /^send/i })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /stop/i }));
    expect(onStop).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText("Message")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Model" })).toBeDisabled();
  });

  it("sendDisabled (allowance used up): typing and the model picker stay usable; only sending is blocked", () => {
    const { onSend } = renderInput({ sendDisabled: true });
    const box = screen.getByLabelText("Message");
    expect(box).toBeEnabled();
    expect(screen.getByRole("button", { name: "Model" })).toBeEnabled();
    expect(screen.getByRole("button", { name: /send/i })).toBeDisabled();
    fireEvent.change(box, { target: { value: "Hello" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onSend).not.toHaveBeenCalled();
    expect(box).toHaveValue("Hello");
  });

  it("is enabled when not busy, with no Stop button", () => {
    renderInput();
    expect(screen.queryByRole("button", { name: /stop/i })).not.toBeInTheDocument();
    expect(screen.getByLabelText("Message")).toBeEnabled();
  });

  it("re-focuses the input after a send once the reply settles", () => {
    const p = props();
    const { rerender } = render(<ChatInput {...p} />);
    const box = screen.getByLabelText("Message");
    fireEvent.change(box, { target: { value: "Hello" } });
    const send = screen.getByRole("button", { name: /send/i });
    send.focus();
    fireEvent.click(send);
    rerender(<ChatInput {...p} busy />);
    expect(box).toBeDisabled();
    rerender(<ChatInput {...p} busy={false} />);
    expect(box).toHaveFocus();
  });

  it("renders the scope picker slot next to the model picker", () => {
    renderInput({ scopePicker: <button type="button">Scope slot</button> });
    expect(screen.getByRole("button", { name: "Scope slot" })).toBeInTheDocument();
  });

  it("shows the selected model on the picker and lists every model when opened", () => {
    renderInput({ selectedModel: "gpt-oss-120b" });
    const trigger = screen.getByRole("button", { name: "Model" });
    expect(trigger).toHaveTextContent("GPT (deeper analysis)");

    fireEvent.click(trigger);
    expect(screen.getByRole("listbox")).toBeInTheDocument();
    expect(screen.getByRole("option", { name: /^Qwen \(fast responses\)/ })).toBeInTheDocument();
    const selected = screen.getByRole("option", { name: /^GPT \(deeper analysis\)/ });
    expect(selected).toHaveAttribute("aria-selected", "true");
    expect(selected).toHaveFocus();
    expect(screen.getByText("Quick answers for everyday questions")).toBeInTheDocument();
    expect(screen.getByText("Slower, more thorough explanations")).toBeInTheDocument();
  });

  it("calls onModelChange and closes the list when a model is picked", () => {
    const { onModelChange } = renderInput();
    fireEvent.click(screen.getByRole("button", { name: "Model" }));
    fireEvent.click(screen.getByRole("option", { name: /^GPT \(deeper analysis\)/ }));
    expect(onModelChange).toHaveBeenCalledWith("gpt-oss-120b");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("moves between models with the arrow keys", () => {
    renderInput();
    fireEvent.click(screen.getByRole("button", { name: "Model" }));
    const [first, second] = screen.getAllByRole("option");
    expect(first).toHaveFocus();
    fireEvent.keyDown(first, { key: "ArrowDown" });
    expect(second).toHaveFocus();
    fireEvent.keyDown(second, { key: "ArrowUp" });
    expect(first).toHaveFocus();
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
