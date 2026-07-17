"use client";

import { useState } from "react";
import { SendHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";

export function ChatInput({
  onSend,
  disabled,
}: {
  onSend: (message: string) => void;
  disabled: boolean;
}) {
  const [value, setValue] = useState("");

  function handleSend() {
    const trimmed = value.trim();
    if (!trimmed) return;
    onSend(trimmed);
    setValue("");
  }

  return (
    <div className="flex items-end gap-2 rounded-2xl border border-border bg-card/60 p-2 backdrop-blur-md transition-colors duration-200 focus-within:border-accent-from/60">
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
  );
}
