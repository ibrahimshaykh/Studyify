"use client";

import { useState } from "react";
import { SendHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";

export function ChatInput({
  onSend,
  disabled,
  models,
  selectedModel,
  onModelChange,
}: {
  onSend: (message: string) => void;
  disabled: boolean;
  models: { id: string; label: string }[];
  selectedModel: string;
  onModelChange: (id: string) => void;
}) {
  const [value, setValue] = useState("");

  function handleSend() {
    const trimmed = value.trim();
    if (!trimmed) return;
    onSend(trimmed);
    setValue("");
  }

  return (
    <div className="flex flex-col gap-2 rounded-2xl border border-border bg-card/60 p-2 backdrop-blur-md transition-colors duration-200 focus-within:border-accent-from/60">
      <div className="flex items-end gap-2">
        <label htmlFor="chat-message" className="sr-only">
          Message
        </label>
        <textarea
          id="chat-message"
          aria-label="Message"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              handleSend();
            }
          }}
          disabled={disabled}
          placeholder="Ask about your notes…"
          className="flex-1 resize-none bg-transparent p-2 text-sm placeholder:text-muted-foreground focus:outline-none"
          rows={2}
        />
        <Button
          onClick={handleSend}
          disabled={disabled}
          className="bg-accent-gradient text-white hover:opacity-90"
        >
          <SendHorizontal aria-hidden="true" className="h-4 w-4" />
          Send
        </Button>
      </div>
      <div className="flex items-center gap-2 px-1">
        <label htmlFor="chat-model" className="sr-only">
          Model
        </label>
        <select
          id="chat-model"
          aria-label="Model"
          value={selectedModel}
          disabled={disabled}
          onChange={(e) => onModelChange(e.target.value)}
          className="h-8 rounded-lg border border-border bg-card/60 px-2 text-xs text-foreground focus:outline-none focus:border-accent-from/60"
        >
          {models.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}
