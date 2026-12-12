"use client";

import { useState } from "react";
import { Link2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { LimitNotice, limitFromErrorBody, type LimitInfo } from "@/components/chat/limit-notice";
import type { NoteRow } from "./note-list";

const GENERIC_ERROR = "Couldn't add that link. Please try again.";
const HAS_SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i;

/**
 * Adds a web page as a note. Deliberately its own form, never nested in the
 * file dropzone's <label> (a click there would open the file picker).
 */
export function UrlNoteForm({ onAdded }: { onAdded: (note: NoteRow) => void }) {
  const [value, setValue] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [limit, setLimit] = useState<LimitInfo | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const raw = value.trim();
    if (!raw || submitting) return;
    const url = HAS_SCHEME.test(raw) ? raw : `https://${raw}`;

    setSubmitting(true);
    setError(null);
    setLimit(null);
    try {
      const res = await fetch("/api/notes/url", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body.note) {
        const reached = res.status === 429 ? limitFromErrorBody(body) : null;
        if (reached) setLimit(reached);
        else setError(body.error?.message ?? GENERIC_ERROR);
        return;
      }
      setValue("");
      onAdded(body.note);
    } catch {
      setError(GENERIC_ERROR);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form
      onSubmit={handleSubmit}
      noValidate
      className="flex flex-col gap-3 rounded-2xl border-2 border-dashed border-border bg-card/60 p-6"
    >
      <label htmlFor="note-url" className="text-sm font-semibold">
        Web address
      </label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <div className="relative flex-1">
          <Link2
            aria-hidden="true"
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
          />
          <input
            id="note-url"
            type="url"
            inputMode="url"
            autoComplete="url"
            placeholder="https://example.com/article"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            disabled={submitting}
            aria-invalid={error ? true : undefined}
            aria-describedby="note-url-hint"
            className="h-10 w-full rounded-lg border border-border bg-background/60 pl-9 pr-3 text-sm outline-none transition-colors focus-visible:border-accent-from/60 focus-visible:ring-2 focus-visible:ring-accent-from/30 disabled:opacity-60"
          />
        </div>
        <Button type="submit" disabled={submitting || !value.trim()}>
          {submitting ? "Adding\u2026" : "Add link"}
        </Button>
      </div>
      <p id="note-url-hint" className="text-xs text-muted-foreground">
        We fetch the page and index its main text, like any other note.
      </p>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {limit && <LimitNotice limit={limit} />}
    </form>
  );
}
