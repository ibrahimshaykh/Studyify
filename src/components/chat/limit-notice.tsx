"use client";

import { useEffect, useState } from "react";
import { Clock, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { isModelId, type ModelId } from "@/lib/ai/model-ids";
import { cn } from "@/lib/utils";

/**
 * A reached limit, as the UI shows it. "model": the chosen chat model (every provider behind it);
 * "user": the app's per-student limit (429 JSON); "search": note search paused by the embedding limit;
 * "allowance": the student's daily token allowance for a model (resets at their local midnight).
 * `resetAt` (ISO) is absent when the reset is unknown.
 */
export type LimitInfo = {
  scope: "model" | "user" | "search" | "allowance";
  modelId?: ModelId;
  modelLabel?: string;
  /** scope "user": the server's sentence ("You've sent a lot of messages."). */
  message?: string;
  resetAt?: string;
  /** scope "allowance": the server's usage numbers for the model. */
  used?: number;
  allowance?: number;
};

const TWO_MINUTES = 2 * 60_000;
const DAY_MS = 86_400_000;

/** The calendar day of `ms` in `timeZone` (the browser's when undefined), as a day number. */
function localDay(ms: number, timeZone?: string): number {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "numeric", day: "numeric" }).formatToParts(ms);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return Date.UTC(get("year"), get("month") - 1, get("day")) / DAY_MS;
}

/**
 * "4:12 PM", "12:20 AM tomorrow" or "Monday 9:00 AM": the reset in the student's local time.
 * `timeZone` / `locale` default to the browser's (tests pin them).
 */
export function formatResetTime(resetMs: number, nowMs: number, timeZone?: string, locale?: string): string {
  const days = localDay(resetMs, timeZone) - localDay(nowMs, timeZone);
  if (days > 1) {
    return new Intl.DateTimeFormat(locale, { weekday: "long", hour: "numeric", minute: "2-digit", timeZone }).format(resetMs);
  }
  const time = new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit", timeZone }).format(resetMs);
  if (days === 1) return `${time} ${new Intl.RelativeTimeFormat(locale, { numeric: "auto" }).format(1, "day")}`;
  return time;
}

/** "in 45 seconds", "in 3 minutes", "in 8 hours". */
export function formatRelativeWait(ms: number, locale?: string): string {
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: "always" });
  if (ms < 60_000) return rtf.format(Math.max(1, Math.ceil(ms / 1000)), "second");
  if (ms < 90 * 60_000) return rtf.format(Math.max(1, Math.round(ms / 60_000)), "minute");
  return rtf.format(Math.round(ms / 3_600_000), "hour");
}

/**
 * The current time, re-read every 30 s (every second in the last two minutes) until `until` passes,
 * and right at it. No timers once it has passed or when there is no `until`.
 */
export function useNow(until?: string | null): number {
  const [now, setNow] = useState(() => Date.now());
  const target = until ? Date.parse(until) : NaN;
  useEffect(() => {
    if (!Number.isFinite(target)) return;
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      const t = Date.now();
      setNow(t);
      const left = target - t;
      if (left > 0) timer = setTimeout(tick, Math.min(left, left <= TWO_MINUTES ? 1000 : 30_000));
    };
    // First read straight away: `now` may date from an earlier render.
    timer = setTimeout(tick, 0);
    return () => clearTimeout(timer);
  }, [target]);
  return now;
}

const validTime = (iso?: string) => (iso && Number.isFinite(Date.parse(iso)) ? iso : undefined);

const count = (n: unknown) => (typeof n === "number" && Number.isFinite(n) && n >= 0 ? n : undefined);

/**
 * The limit in an app 429 body, else null: `RATE_LIMITED` (`{ message, resetAt }`) or
 * `ALLOWANCE_REACHED` (`{ modelId, modelLabel, used, allowance, resetAt }`).
 */
export function limitFromErrorBody(body: unknown): LimitInfo | null {
  const error = (
    body as {
      error?: { code?: unknown; message?: unknown; resetAt?: unknown; modelId?: unknown; modelLabel?: unknown; used?: unknown; allowance?: unknown };
    } | null
  )?.error;
  if (!error) return null;
  const resetAt = validTime(typeof error.resetAt === "string" ? error.resetAt : undefined);
  if (error.code === "ALLOWANCE_REACHED") {
    const used = count(error.used);
    const allowance = count(error.allowance);
    return {
      scope: "allowance",
      ...(isModelId(error.modelId) ? { modelId: error.modelId } : {}),
      ...(typeof error.modelLabel === "string" ? { modelLabel: error.modelLabel } : {}),
      ...(used !== undefined ? { used } : {}),
      ...(allowance !== undefined ? { allowance } : {}),
      ...(resetAt ? { resetAt } : {}),
    };
  }
  if (error.code !== "RATE_LIMITED") return null;
  return {
    scope: "user",
    ...(typeof error.message === "string" ? { message: error.message } : {}),
    ...(resetAt ? { resetAt } : {}),
  };
}

/**
 * "Limit reached for Qwen (fast responses). Try again after 4:12 PM (in 3 minutes)." with a live
 * countdown. Retry (when given) stays disabled until the reset unless `retryNow`; nothing is resent
 * automatically. The countdown is hidden from screen readers so the status is not re-announced each tick.
 */
export function LimitNotice({
  limit,
  onRetry,
  switchTo,
  retryNow = false,
  timeZone,
  locale,
  className,
}: {
  limit: LimitInfo;
  onRetry?: () => void;
  /** scope "model" / "allowance": the other model (its own limit / allowance left today). */
  switchTo?: { label: string; onSelect: () => void } | null;
  retryNow?: boolean;
  /** Tests pin a zone and locale; the browser's otherwise. */
  timeZone?: string;
  locale?: string;
  className?: string;
}) {
  const resetAt = validTime(limit.resetAt);
  const now = useNow(resetAt);
  const resetMs = resetAt ? Date.parse(resetAt) : NaN;
  const left = resetMs - now;
  const waiting = left > 0;
  const at = waiting ? formatResetTime(resetMs, now, timeZone, locale) : "";
  const countdown = waiting ? (
    <span aria-hidden="true">
      {" "}({formatRelativeWait(left, locale)})
    </span>
  ) : null;

  let text: React.ReactNode;
  const label = limit.modelLabel ?? "this model";
  if (limit.scope === "allowance") {
    // The reset is the student's next local midnight, so the time alone reads naturally ("12:00 AM").
    text = !resetAt
      ? `You've used today's allowance for ${label}.`
      : waiting
        ? `You've used today's allowance for ${label}. It resets at ${new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit", timeZone }).format(resetMs)}.`
        : `Your allowance for ${label} has reset. You can try again now.`;
  } else if (limit.scope === "search") {
    text = waiting ? (
      <>Searching your notes is paused (limit reached) until {at}. This answer uses general knowledge, not your notes.</>
    ) : (
      <>Searching your notes is paused (limit reached). This answer uses general knowledge, not your notes.</>
    );
  } else if (!resetAt) {
    text = "Limit reached. Try again in a minute.";
  } else {
    const lead =
      limit.scope === "user"
        ? (limit.message ?? "You've sent a lot of messages.")
        : `Limit reached${limit.modelLabel ? ` for ${limit.modelLabel}` : ""}.`;
    text = waiting ? (
      <>
        {lead} Try again after {at}
        {countdown}.
      </>
    ) : (
      <>{lead} You can try again now.</>
    );
  }

  const search = limit.scope === "search";
  return (
    <div
      role="status"
      className={cn(
        "flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-xl border text-sm",
        search
          ? "border-border bg-card/50 px-3 py-1.5 text-xs text-muted-foreground"
          : "border-amber-500/30 bg-amber-500/10 px-3 py-2 text-amber-800 dark:text-amber-200",
        className,
      )}
    >
      <div className="flex min-w-0 items-start gap-2">
        <Clock aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
        <div className="min-w-0">
          <p>{text}</p>
          {(limit.scope === "model" || limit.scope === "allowance") && switchTo && (
            <p>
              Or{" "}
              <button
                type="button"
                onClick={switchTo.onSelect}
                className="font-medium underline underline-offset-2 hover:no-underline focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-from/60"
              >
                switch to {switchTo.label}
              </button>{" "}
              {limit.scope === "allowance" ? "\u2014 it still has allowance left today." : "\u2014 it has its own limit."}
            </p>
          )}
        </div>
      </div>
      {onRetry && (
        <Button variant="outline" size="sm" disabled={waiting && !retryNow} onClick={onRetry}>
          <RotateCcw aria-hidden="true" />
          Retry
        </Button>
      )}
    </div>
  );
}
