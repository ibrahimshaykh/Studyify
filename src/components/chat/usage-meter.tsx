"use client";

import { useCallback, useEffect, useId, useState } from "react";
import { ChevronDown } from "lucide-react";
import { isModelId, type ModelId } from "@/lib/ai/model-ids";
import { isExhausted, type ModelUsage } from "@/lib/usage/types";
import { cn } from "@/lib/utils";

const WARN_AT = 0.8;
const MAX_TIMER_MS = 24 * 3_600_000;

/** The browser's IANA zone (the server falls back to UTC when it is missing or unknown). */
export function browserTimeZone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
  } catch {
    return undefined;
  }
}

const isUsage = (u: unknown): u is ModelUsage => {
  const v = u as Partial<ModelUsage> | null;
  return (
    !!v &&
    isModelId(v.modelId) &&
    typeof v.label === "string" &&
    typeof v.used === "number" &&
    typeof v.allowance === "number" &&
    typeof v.resetAt === "string" &&
    Number.isFinite(Date.parse(v.resetAt))
  );
};

/**
 * The student's daily usage per model: loaded from GET /api/chat/usage on mount, updated from the
 * chat's `data-usage` parts (`apply`), and reloaded just after the next reset.
 */
export function useChatUsage() {
  const [models, setModels] = useState<ModelUsage[] | null>(null);

  const refresh = useCallback(() => {
    const zone = browserTimeZone();
    fetch(`/api/chat/usage${zone ? `?timeZone=${encodeURIComponent(zone)}` : ""}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((body: { models?: unknown } | null) => {
        const list = Array.isArray(body?.models) ? body.models.filter(isUsage) : [];
        if (list.length) setModels(list);
      })
      .catch(() => {}); // the meter just stays as it was
  }, []);

  useEffect(refresh, [refresh]);

  // Reload right after the soonest reset, so the meter (and the input's notice) clear at local midnight.
  const nextReset = models ? Math.min(...models.map((m) => Date.parse(m.resetAt))) : NaN;
  useEffect(() => {
    if (!Number.isFinite(nextReset)) return;
    const timer = setTimeout(refresh, Math.min(Math.max(0, nextReset - Date.now()) + 1000, MAX_TIMER_MS));
    return () => clearTimeout(timer);
  }, [nextReset, refresh]);

  /** One model's usage after a reply (a `data-usage` part) or from an allowance error. */
  const apply = useCallback((usage: ModelUsage) => {
    setModels((prev) => {
      if (!prev) return [usage];
      return prev.some((m) => m.modelId === usage.modelId)
        ? prev.map((m) => (m.modelId === usage.modelId ? usage : m))
        : [...prev, usage];
    });
  }, []);

  return { models, apply, refresh };
}

function levelOf(u: ModelUsage): "ok" | "warn" | "full" {
  if (isExhausted(u)) return "full";
  return u.used >= u.allowance * WARN_AT ? "warn" : "ok";
}

const FILL: Record<ReturnType<typeof levelOf>, string> = {
  ok: "bg-accent-gradient",
  warn: "bg-amber-500",
  full: "bg-red-500",
};

/**
 * "Qwen (fast responses): 12,400 of 50,000 tokens used today · resets at 12:00 AM" with a slim bar
 * for the selected model (amber from 80 %, red at 100 %), and a toggle listing both models.
 * `timeZone` / `locale` default to the browser's (tests pin them).
 */
export function UsageMeter({
  models,
  modelId,
  timeZone,
  locale,
  className,
}: {
  models: ModelUsage[] | null;
  modelId: ModelId;
  timeZone?: string;
  locale?: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const listId = useId();
  const selected = models?.find((m) => m.modelId === modelId);
  if (!models || !selected) return null;

  const number = new Intl.NumberFormat(locale);
  const time = new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit", timeZone });
  const level = levelOf(selected);
  const shown = Math.min(selected.used, selected.allowance);
  const percent = selected.allowance > 0 ? (shown / selected.allowance) * 100 : 100;
  const text =
    `${selected.label}: ${number.format(selected.used)} of ${number.format(selected.allowance)} tokens used today` +
    ` · resets at ${time.format(Date.parse(selected.resetAt))}`;

  return (
    <div className={cn("flex flex-col gap-1 px-1", className)}>
      <div className="flex items-center gap-2">
        <div
          role="progressbar"
          aria-label={`${selected.label} tokens used today`}
          aria-valuemin={0}
          aria-valuemax={selected.allowance}
          aria-valuenow={shown}
          aria-valuetext={text}
          className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-border/60"
        >
          <div
            data-testid="usage-meter-fill"
            data-level={level}
            className={cn("h-full rounded-full transition-[width] duration-300", FILL[level])}
            style={{ width: `${percent}%` }}
          />
        </div>
        <button
          type="button"
          aria-label="Usage for both models"
          aria-expanded={open}
          aria-controls={listId}
          onClick={() => setOpen((v) => !v)}
          className="rounded-md p-0.5 text-muted-foreground transition-colors duration-150 hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-from/60"
        >
          <ChevronDown aria-hidden="true" className={cn("h-3.5 w-3.5 transition-transform duration-150", open && "rotate-180")} />
        </button>
      </div>
      <p
        data-testid="usage-meter-text"
        className={cn("text-[11px]", level === "ok" ? "text-muted-foreground" : level === "warn" ? "text-amber-700 dark:text-amber-300" : "text-red-600 dark:text-red-400")}
      >
        {text}
      </p>
      {open && (
        <ul id={listId} className="space-y-0.5 text-[11px] text-muted-foreground">
          {models.map((m) => (
            <li key={m.modelId}>
              {`${m.label}: ${number.format(m.used)} of ${number.format(m.allowance)} tokens`}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
