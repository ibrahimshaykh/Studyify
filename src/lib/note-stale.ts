/**
 * A note still "queued" this long after its last update was never picked up by ingestion (e.g. the
 * Inngest app wasn't synced after a deploy, or the event was lost). Ingestion moves a note out of
 * "queued" within seconds once a run starts, so the student is offered Retry instead of waiting forever.
 */
export const STALE_QUEUED_MS = 15 * 60 * 1000;

type QueuedLike = { status?: string | null; stage?: string | null; updatedAt?: Date | string | null };

/** True for a processing note stuck in the "queued" stage for at least STALE_QUEUED_MS. */
export function isStaleQueued(n: QueuedLike, now: number = Date.now()): boolean {
  if (n.status !== "processing" || n.stage !== "queued" || !n.updatedAt) return false;
  const at = new Date(n.updatedAt).getTime();
  return Number.isFinite(at) && now - at >= STALE_QUEUED_MS;
}
