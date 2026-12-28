"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronDown, SendHorizontal, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { MODEL_LABELS, isModelId } from "@/lib/ai/model-ids";
import { cn } from "@/lib/utils";
import { focusInitialOption, moveOptionFocus } from "./listbox-nav";

/**
 * Hand-rolled listbox instead of a native <select>: the OS renders a native
 * select's option popup with its own chrome (a flat white panel on Windows)
 * that no CSS reaches, which clashed with the dark glass theme. Options
 * carry proper listbox/option roles so the picker stays accessible; arrow keys move between options.
 */
function ModelPicker({
  models,
  selectedModel,
  onModelChange,
  disabled,
}: {
  models: { id: string; label: string; description?: string }[];
  selectedModel: string;
  onModelChange: (id: string) => void;
  disabled: boolean;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  useEffect(() => {
    if (!open) return;
    focusInitialOption(listRef.current);
    function onPointerDown(event: PointerEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  // Technical ids never reach the UI: fall back to the plain-language label.
  const selectedLabel =
    models.find((m) => m.id === selectedModel)?.label ??
    (isModelId(selectedModel) ? MODEL_LABELS[selectedModel] : "Model");

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        aria-label="Model"
        aria-haspopup="listbox"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen((current) => !current)}
        className="flex h-8 items-center gap-1.5 rounded-lg border border-border bg-card/60 px-2.5 text-xs text-foreground transition-colors duration-150 hover:border-accent-from/60 focus:outline-none focus-visible:border-accent-from/60 disabled:opacity-50"
      >
        {selectedLabel}
        <ChevronDown
          aria-hidden="true"
          className={cn(
            "h-3.5 w-3.5 text-muted-foreground transition-transform duration-150",
            open && "rotate-180"
          )}
        />
      </button>
      {open && (
        <ul
          ref={listRef}
          role="listbox"
          aria-label="Models"
          onKeyDown={(e) => moveOptionFocus(e, listRef.current)}
          className="absolute bottom-full left-0 z-20 mb-2 min-w-40 overflow-hidden rounded-xl border border-border bg-popover/95 p-1 shadow-[0_8px_24px_rgb(0_0_0/0.25),0_0_12px_var(--color-accent-glow)] backdrop-blur-md"
        >
          {models.map((m) => {
            const isSelected = m.id === selectedModel;
            return (
              <li key={m.id}>
                <button
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  onClick={() => {
                    onModelChange(m.id);
                    setOpen(false);
                  }}
                  className={cn(
                    "flex w-full items-center justify-between gap-3 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors duration-150 hover:bg-accent/60 focus:outline-none focus-visible:bg-accent/60",
                    isSelected ? "text-foreground" : "text-muted-foreground"
                  )}
                >
                  <span className="flex min-w-0 flex-col">
                    <span>{m.label}</span>
                    {m.description && <span className="text-[11px] font-normal text-muted-foreground">{m.description}</span>}
                  </span>
                  {isSelected && (
                    <span aria-hidden="true" className="h-3.5 w-1 rounded-full bg-accent-gradient" />
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export function ChatInput({
  onSend,
  onStop,
  busy,
  disabled = false,
  sendDisabled = false,
  models,
  selectedModel,
  onModelChange,
  scopePicker,
}: {
  onSend: (message: string) => void;
  /** Stops the reply in progress. */
  onStop: () => void;
  /** A reply is being requested or streamed: the input is locked and Send becomes Stop. */
  busy: boolean;
  /** Locks the input for other reasons (e.g. a conversation is loading). */
  disabled?: boolean;
  /** Blocks only sending (the selected model's daily allowance is used up): typing and the model picker stay usable. */
  sendDisabled?: boolean;
  models: { id: string; label: string; description?: string }[];
  selectedModel: string;
  onModelChange: (id: string) => void;
  /** Rendered next to the model picker (the note-scope picker). */
  scopePicker?: ReactNode;
}) {
  const [value, setValue] = useState("");
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  // Set on send; once the reply settles the input is unlocked and focus returns to it.
  const refocusRef = useRef(false);
  const locked = busy || disabled;

  useEffect(() => {
    if (locked || !refocusRef.current) return;
    refocusRef.current = false;
    textareaRef.current?.focus();
  }, [locked]);

  function handleSend() {
    const trimmed = value.trim();
    if (!trimmed || locked || sendDisabled) return;
    refocusRef.current = true;
    onSend(trimmed);
    setValue("");
    textareaRef.current?.focus();
  }

  return (
    <div className="flex flex-col gap-2 rounded-2xl border border-border bg-card/60 p-2 backdrop-blur-md transition-colors duration-200 focus-within:border-accent-from/60">
      <div className="flex items-end gap-2">
        <label htmlFor="chat-message" className="sr-only">
          Message
        </label>
        <textarea
          ref={textareaRef}
          id="chat-message"
          aria-label="Message"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              handleSend();
            }
          }}
          disabled={locked}
          dir="auto"
          placeholder={"Ask about your notes\u2026"}
          className="min-w-0 flex-1 resize-none bg-transparent p-2 text-sm placeholder:text-muted-foreground focus:outline-none disabled:opacity-60"
          rows={2}
        />
        {busy ? (
          <Button
            onClick={onStop}
            variant="outline"
            aria-label="Stop generating"
            className="border-border bg-card/60 focus-visible:border-accent-from/60"
          >
            <Square aria-hidden="true" className="h-3.5 w-3.5 fill-current" />
            Stop
          </Button>
        ) : (
          <Button
            onClick={handleSend}
            disabled={disabled || sendDisabled}
            className="bg-accent-gradient text-white hover:opacity-90"
          >
            <SendHorizontal aria-hidden="true" className="h-4 w-4" />
            Send
          </Button>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2 px-1">
        <ModelPicker
          models={models}
          selectedModel={selectedModel}
          onModelChange={onModelChange}
          disabled={locked}
        />
        {scopePicker}
      </div>
    </div>
  );
}
