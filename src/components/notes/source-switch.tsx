"use client";

import { useRef } from "react";
import { FileUp, Link2 } from "lucide-react";
import { cn } from "@/lib/utils";

export type NoteSource = "file" | "url";

const OPTIONS: { value: NoteSource; label: string; Icon: typeof FileUp }[] = [
  { value: "file", label: "File", Icon: FileUp },
  { value: "url", label: "Web URL", Icon: Link2 },
];

const PREV_KEYS = new Set(["ArrowLeft", "ArrowUp"]);
const NEXT_KEYS = new Set(["ArrowRight", "ArrowDown"]);

/** Segmented `File | Web URL` control (a radio group: arrow keys move and select). */
export function SourceSwitch({ value, onChange }: { value: NoteSource; onChange: (next: NoteSource) => void }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);

  function handleKeyDown(e: React.KeyboardEvent, i: number) {
    let next: number;
    if (PREV_KEYS.has(e.key)) next = (i - 1 + OPTIONS.length) % OPTIONS.length;
    else if (NEXT_KEYS.has(e.key)) next = (i + 1) % OPTIONS.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = OPTIONS.length - 1;
    else return;
    e.preventDefault();
    onChange(OPTIONS[next].value);
    refs.current[next]?.focus();
  }

  return (
    <div
      role="radiogroup"
      aria-label="Note source"
      className="inline-flex w-fit gap-1 rounded-xl border border-border bg-card/60 p-1"
    >
      {OPTIONS.map(({ value: v, label, Icon }, i) => {
        const active = v === value;
        return (
          <button
            key={v}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={active}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(v)}
            onKeyDown={(e) => handleKeyDown(e, i)}
            className={cn(
              "flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-from/60",
              active ? "bg-accent text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
            )}
          >
            <Icon aria-hidden="true" className="h-4 w-4" />
            {label}
          </button>
        );
      })}
    </div>
  );
}
