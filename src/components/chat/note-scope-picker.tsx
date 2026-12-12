"use client";

import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, Library } from "lucide-react";
import { cn } from "@/lib/utils";
import { focusInitialOption, moveOptionFocus } from "./listbox-nav";

/** The chat API accepts at most this many noteIds per request. */
export const MAX_SCOPE_NOTES = 20;

export type ScopeNote = { id: string; title: string };

/** State of the fetched notes list, which only supplies names and choices (never filters the selection). */
export type ScopeNotesStatus = "loading" | "ready" | "error";

function scopeLabel(count: number): string {
  if (count === 0) return "All notes";
  return count === 1 ? "1 note" : `${count} notes`;
}

/**
 * Which notes the chat searches: "All notes" (empty selection) or up to 20 chosen notes.
 * Same hand-rolled listbox as the model picker, multi-select: it stays open while picking.
 * `selected` is the source of truth: ids the fetched list doesn't name are kept and counted as
 * unavailable, never dropped (the server enforces ownership and readiness).
 */
export function NoteScopePicker({
  notes,
  selected,
  onChange,
  disabled = false,
  status = "ready",
  onRetry,
}: {
  notes: ScopeNote[];
  selected: string[];
  onChange: (ids: string[]) => void;
  disabled?: boolean;
  status?: ScopeNotesStatus;
  /** Reloads the notes list after a failed load. */
  onRetry?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const chosen = new Set(selected);
  const full = selected.length >= MAX_SCOPE_NOTES;
  const known = new Set(notes.map((n) => n.id));
  const unavailable = status === "ready" ? selected.filter((id) => !known.has(id)).length : 0;

  useEffect(() => {
    if (!open) return;
    focusInitialOption(listRef.current);
    function onPointerDown(event: PointerEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      setOpen(false);
      triggerRef.current?.focus();
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  function toggle(id: string) {
    if (chosen.has(id)) onChange(selected.filter((x) => x !== id));
    else if (!full) onChange([...selected, id]);
  }

  const optionClass =
    "flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors duration-150 hover:bg-accent/60 focus:outline-none focus-visible:bg-accent/60 aria-disabled:cursor-not-allowed aria-disabled:opacity-50";

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        aria-label={`Note scope: ${scopeLabel(selected.length)}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen((current) => !current)}
        className="flex h-8 items-center gap-1.5 rounded-lg border border-border bg-card/60 px-2.5 text-xs text-foreground transition-colors duration-150 hover:border-accent-from/60 focus:outline-none focus-visible:border-accent-from/60 disabled:opacity-50"
      >
        <Library aria-hidden="true" className="h-3.5 w-3.5 text-muted-foreground" />
        {scopeLabel(selected.length)}
        <ChevronDown
          aria-hidden="true"
          className={cn("h-3.5 w-3.5 text-muted-foreground transition-transform duration-150", open && "rotate-180")}
        />
      </button>
      {open && (
        <div className="absolute bottom-full left-0 z-20 mb-2 w-64 overflow-hidden rounded-xl border border-border bg-popover/95 p-1 shadow-[0_8px_24px_rgb(0_0_0/0.25),0_0_12px_var(--color-accent-glow)] backdrop-blur-md">
          <ul
            ref={listRef}
            role="listbox"
            aria-label="Notes to search"
            aria-multiselectable="true"
            onKeyDown={(e) => moveOptionFocus(e, listRef.current)}
            className="max-h-64 overflow-y-auto"
          >
            <li>
              <button
                type="button"
                role="option"
                aria-selected={selected.length === 0}
                onClick={() => onChange([])}
                className={cn(optionClass, selected.length === 0 ? "text-foreground" : "text-muted-foreground")}
              >
                <Check aria-hidden="true" className={cn("h-3.5 w-3.5 shrink-0", selected.length > 0 && "invisible")} />
                All notes
              </button>
            </li>
            {notes.map((n) => {
              const isChosen = chosen.has(n.id);
              const blocked = !isChosen && full;
              return (
                <li key={n.id}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={isChosen}
                    aria-disabled={blocked || undefined}
                    onClick={() => toggle(n.id)}
                    title={n.title}
                    className={cn(optionClass, isChosen ? "text-foreground" : "text-muted-foreground")}
                  >
                    <Check aria-hidden="true" className={cn("h-3.5 w-3.5 shrink-0", !isChosen && "invisible")} />
                    <span dir="auto" className="truncate">
                      {n.title}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          {unavailable > 0 && (
            <p className="px-2.5 py-1 text-[0.7rem] text-muted-foreground">
              {unavailable === 1 ? "1 note unavailable" : `${unavailable} notes unavailable`}
            </p>
          )}
          {status === "error" ? (
            <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-xs text-destructive">
              <span>Couldn&apos;t load notes.</span>
              <button
                type="button"
                onClick={onRetry}
                className="rounded-md border border-border px-2 py-0.5 text-foreground transition-colors duration-150 hover:border-accent-from/60 focus:outline-none focus-visible:border-accent-from/60"
              >
                Retry
              </button>
            </div>
          ) : status === "loading" ? (
            <p className="px-2.5 py-1.5 text-xs text-muted-foreground">{"Loading notes\u2026"}</p>
          ) : notes.length === 0 ? (
            <p className="px-2.5 py-1.5 text-xs text-muted-foreground">No ready notes yet.</p>
          ) : (
            <p className="border-t border-border px-2.5 pt-1.5 pb-1 text-[0.7rem] text-muted-foreground">
              {full ? `Up to ${MAX_SCOPE_NOTES} notes per chat.` : `Pick up to ${MAX_SCOPE_NOTES} notes.`}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
