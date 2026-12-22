import { NonRetriableError, RetryAfterError } from "inngest";
import { inngest, NOTE_DELETED, NOTE_INGEST_REQUESTED, type NoteIngestRequestedData } from "@/inngest/client";
import { connectDB } from "@/lib/db";
import { Note } from "@/models/note.model";
import { Chunk } from "@/models/chunk.model";
import { putArtifact, getArtifact, deleteArtifacts } from "@/lib/rag/ingest-store";
import { splitSegments } from "@/lib/rag/split";
import { embedDocuments, EMBEDDING_MODEL_ID } from "@/lib/ai/embeddings";
import { isRateLimitError, rateLimitResetOf } from "@/lib/ai/rate-limit-info";
import { extractSegments } from "@/lib/text-extraction";
import { IngestError } from "@/lib/rag/errors";
import { ensureVectorIndexOnce } from "@/lib/rag/vector-index-runtime";
import { isBlobStoreUrl } from "@/lib/blob-path";
import { MAX_FILE_SIZE } from "@/lib/constants";
import {
  INGEST_ERROR_MESSAGES,
  type ChunkDraft,
  type IngestErrorCode,
  type Segment,
} from "@/lib/rag/types";

// Gemini Embedding free tier: 30K tokens/min, so one batch of <= 1,000-char chunks stays well under it.
export const EMBED_BATCH_SIZE = 50;
/** Wait assumed when an embedding 429 carries no reset info. */
const UNKNOWN_RESET_MS = 60_000;
/** A reset further away than this is a daily cap: fail now (EMBEDDING_LIMIT) instead of waiting. */
const MAX_WAIT_MS = 6 * 60 * 60_000;
const EXTRACTED_TEXT_CAP = 1_000_000;
// The splitter stops at 2,000 chunks of <= 1,000 chars, so it never consumes
// much more than ~2M chars. Capping stored segments well above that keeps the
// segments artifact far below MongoDB's 16 MB document limit.
const SEGMENT_CHARS_CAP = 3_000_000;
const TITLE_CAP = 200;
const DOWNLOAD_TIMEOUT_MS = 60_000;

// Retrying these cannot succeed: fail fast instead of burning 3 retries.
const PERMANENT: ReadonlySet<IngestErrorCode> = new Set<IngestErrorCode>([
  "EMPTY_CONTENT",
  "UNSUPPORTED_FILE",
  "URL_INVALID",
  "URL_BLOCKED",
  "URL_TOO_LARGE",
  "URL_UNSUPPORTED_TYPE",
  "URL_NO_CONTENT",
]);

type Ctx = { noteId: string; userId: string };
type NoteRecord = {
  _id: unknown;
  title: string;
  storageKey: string;
  fileType: string;
  sourceType?: string | null;
  sourceUrl?: string | null;
  chunkCount?: number | null;
  ingestVersion?: number | null;
  status?: string | null;
  stage?: string | null;
};

const isReindex = (note: Pick<NoteRecord, "chunkCount">) => (note.chunkCount ?? 0) > 0;

async function loadNote(ctx: Ctx): Promise<NoteRecord | null> {
  await connectDB();
  return (await Note.findOne({ _id: ctx.noteId, userId: ctx.userId })) as NoteRecord | null;
}

/**
 * The note if this run's `version` is still pending. Null when the note is
 * gone, or when `version` is already live (another run for the same event
 * finished it first) -- either way the step ends quietly.
 */
async function loadPending(ctx: Ctx, version: number): Promise<NoteRecord | null> {
  const note = await loadNote(ctx);
  if (!note || (note.ingestVersion ?? 0) >= version) return null;
  return note;
}

/** A write raced a note deletion: drop whatever this run left behind. */
async function purgeIfDeleted(ctx: Ctx): Promise<boolean> {
  if (await Note.exists({ _id: ctx.noteId })) return false;
  await Chunk.deleteMany({ noteId: ctx.noteId, userId: ctx.userId });
  await deleteArtifacts(ctx.noteId);
  return true;
}

function isKnownCode(v: unknown): v is IngestErrorCode {
  return typeof v === "string" && Object.hasOwn(INGEST_ERROR_MESSAGES, v);
}

function topLevelMessage(err: unknown): string {
  if (err && typeof err === "object" && typeof (err as { message?: unknown }).message === "string") {
    return (err as { message: string }).message;
  }
  return "";
}

// Both parses read ONLY the top-level message, at its fixed ends. Remote text
// (a page's Content-Type, an HTTP status line...) can appear only in the
// middle -- after our "CODE: " prefix and before the handler's trailing tag --
// and in `cause`s, which are never read.
const CODE_PREFIX = /^([A-Z_]+)(?=:|\s|$)/;
const VERSION_TAG = /\s\[ingest-version=(\d+)\]$/;

/**
 * Inngest serialises step errors: by the time onFailure runs the IngestError
 * class and its `code` may be gone, but the message ("CODE" or "CODE: detail")
 * survives. Top-level `code` first, then the message prefix; else INTERNAL.
 */
export function errorCodeOf(err: unknown): IngestErrorCode {
  const own = err && typeof err === "object" ? (err as { code?: unknown }).code : undefined;
  if (isKnownCode(own)) return own;
  const m = CODE_PREFIX.exec(topLevelMessage(err));
  return m && isKnownCode(m[1]) ? m[1] : "INTERNAL";
}

/**
 * The version a failed run was writing: the tag the handler appends as the
 * very end of the top-level message (the message is the only field that
 * reliably survives Inngest's serialisation into onFailure). Null when absent
 * -- e.g. the run failed inside `prepare`.
 */
export function failedVersionOf(err: unknown): number | null {
  const m = VERSION_TAG.exec(topLevelMessage(err));
  if (!m) return null;
  const v = Number(m[1]);
  return Number.isSafeInteger(v) && v > 0 ? v : null;
}

function toStepError(err: unknown, fallback: IngestErrorCode): Error {
  const ingest =
    err instanceof IngestError
      ? err
      : new IngestError(fallback, err instanceof Error ? err.message : String(err));
  if (PERMANENT.has(ingest.code)) return new NonRetriableError(ingest.message, { cause: ingest });
  return ingest;
}

function hostnameOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

function capSegments(segments: Segment[]): { segments: Segment[]; capped: boolean } {
  let total = 0;
  const out: Segment[] = [];
  for (const s of segments) {
    if (total + s.text.length > SEGMENT_CHARS_CAP) {
      const room = SEGMENT_CHARS_CAP - total;
      if (room > 0) out.push({ ...s, text: s.text.slice(0, room) });
      return { segments: out, capped: true };
    }
    out.push(s);
    total += s.text.length;
  }
  return { segments: out, capped: false };
}

// ---------------------------------------------------------------- steps

export async function prepareStep(ctx: Ctx): Promise<{ version: number } | null> {
  const note = await loadNote(ctx);
  if (!note) return null;
  // Chunks can be written before the index exists; this only makes sure it gets created (not awaited).
  void ensureVectorIndexOnce();
  const version = (note.ingestVersion ?? 0) + 1;
  // A note with working chunks stays "ready" (old chunks keep serving) while
  // it is re-indexed; only notes without chunks show as processing.
  const $set = isReindex(note)
    ? { status: "ready", stage: "reindexing" }
    : { status: "processing", stage: "extracting" };
  await Note.updateOne(
    { _id: ctx.noteId, userId: ctx.userId },
    { $set, $unset: { errorCode: "", errorMessage: "", resumeAt: "" } },
  );
  return { version };
}

/** Download a note file; only the Vercel Blob store is allowed, no redirects, size-capped. */
async function downloadBlob(url: string): Promise<Buffer> {
  if (!isBlobStoreUrl(url)) {
    throw new IngestError("EXTRACTION_FAILED", "file URL is not on the blob store");
  }
  const res = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
  if (!res.ok) throw new IngestError("EXTRACTION_FAILED", `file download returned HTTP ${res.status}`);
  const declared = Number(res.headers?.get?.("content-length"));
  if (Number.isFinite(declared) && declared > MAX_FILE_SIZE) {
    throw new IngestError("EXTRACTION_FAILED", "file exceeds size cap");
  }
  if (!res.body) {
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > MAX_FILE_SIZE) throw new IngestError("EXTRACTION_FAILED", "file exceeds size cap");
    return buf;
  }
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_FILE_SIZE) {
      // A failing cancel must not replace the IngestError we are about to throw.
      await reader.cancel().catch(() => {});
      throw new IngestError("EXTRACTION_FAILED", "file exceeds size cap");
    }
    parts.push(value);
  }
  return Buffer.concat(parts);
}

export async function extractStep(
  ctx: Ctx,
  version: number,
): Promise<{ segmentCount: number; charCount: number; truncated: boolean } | null> {
  const note = await loadPending(ctx, version);
  if (!note) return null;

  let segments: Segment[];
  let truncated = false;
  const $set: Record<string, unknown> = {};
  try {
    if (note.sourceType === "url") {
      const { extractUrlSegments } = await import("@/lib/text-extraction/url");
      const page = await extractUrlSegments(note.sourceUrl ?? note.storageKey);
      segments = page.segments;
      $set.title = (page.title.trim() || hostnameOf(page.finalUrl)).slice(0, TITLE_CAP);
      $set.sourceUrl = page.finalUrl;
    } else {
      const buffer = await downloadBlob(note.storageKey);
      if (note.fileType === "csv") {
        const { extractCsvSegments } = await import("@/lib/text-extraction/csv");
        ({ segments, truncated } = await extractCsvSegments(buffer));
      } else {
        segments = await extractSegments(note.fileType as Parameters<typeof extractSegments>[0], buffer);
      }
    }
  } catch (err) {
    console.error(`[ingest-note] extract failed for note ${ctx.noteId}:`, err);
    throw toStepError(err, "EXTRACTION_FAILED");
  }

  const capped = capSegments(segments);
  segments = capped.segments;
  truncated ||= capped.capped;

  const fullText = segments.map((s) => s.text).join("\n\n");
  if (note.sourceType === "url") $set.sizeBytes = Buffer.byteLength(fullText);
  $set.extractedText = fullText.slice(0, EXTRACTED_TEXT_CAP);

  await putArtifact(ctx.noteId, version, "segments", segments);
  await Note.updateOne({ _id: ctx.noteId, userId: ctx.userId }, { $set });
  return { segmentCount: segments.length, charCount: fullText.length, truncated };
}

export async function splitStep(
  ctx: Ctx,
  version: number,
  extractTruncated: boolean,
): Promise<{ chunkCount: number; truncated: boolean } | null> {
  const note = await loadPending(ctx, version);
  if (!note) return null;
  const segments = await getArtifact<Segment[]>(ctx.noteId, version, "segments");
  const { chunks, truncated } = splitSegments(segments);
  if (chunks.length === 0) throw new NonRetriableError("EMPTY_CONTENT", { cause: new IngestError("EMPTY_CONTENT") });
  await putArtifact(ctx.noteId, version, "chunks", chunks);
  return { chunkCount: chunks.length, truncated: truncated || extractTruncated };
}

export async function embedBatchStep(
  ctx: Ctx,
  version: number,
  batchIndex: number,
): Promise<{ written: number } | null> {
  const note = await loadPending(ctx, version);
  if (!note) return null;
  const filter = { _id: ctx.noteId, userId: ctx.userId };
  if (note.stage === "waiting") {
    // Resuming after a rate-limit pause.
    await Note.updateOne(filter, { $set: { stage: isReindex(note) ? "reindexing" : "embedding" }, $unset: { resumeAt: "" } });
  } else if (batchIndex === 0 && !isReindex(note)) {
    await Note.updateOne(filter, { $set: { stage: "embedding" } });
  }

  const drafts = await getArtifact<ChunkDraft[]>(ctx.noteId, version, "chunks", {
    slice: [batchIndex * EMBED_BATCH_SIZE, EMBED_BATCH_SIZE],
  });
  if (drafts.length === 0) return { written: 0 };

  let vectors: number[][];
  try {
    vectors = await embedDocuments(drafts.map((d) => d.text));
  } catch (err) {
    if (isRateLimitError(err)) await waitForEmbeddingLimit(ctx, err, batchIndex);
    console.error(`[ingest-note] embedding failed for note ${ctx.noteId} batch ${batchIndex}:`, err);
    throw new IngestError("EMBEDDING_FAILED", err instanceof Error ? err.message : String(err));
  }
  if (vectors.length !== drafts.length) {
    throw new IngestError("EMBEDDING_FAILED", `got ${vectors.length} vectors for ${drafts.length} texts`);
  }

  const sourceUrl = note.sourceType === "url" ? (note.sourceUrl ?? undefined) : undefined;
  // Upserts keyed by (noteId, ingestVersion, chunkIndex): a retried batch
  // overwrites its own rows and never duplicates them.
  await Chunk.bulkWrite(
    drafts.map((d, i) => ({
      updateOne: {
        filter: { noteId: ctx.noteId, ingestVersion: version, chunkIndex: d.chunkIndex },
        update: {
          $set: {
            userId: ctx.userId,
            text: d.text,
            embedding: vectors[i],
            embeddingModel: EMBEDDING_MODEL_ID,
            sourceName: note.title,
            loc: d.loc,
            ...(sourceUrl ? { sourceUrl } : {}),
          },
        },
        upsert: true,
      },
    })),
    { ordered: false },
  );

  if (await purgeIfDeleted(ctx)) return null;
  return { written: drafts.length };
}

/**
 * An embedding 429: the note shows "waiting" until `resumeAt` and Inngest retries the step then
 * (RetryAfterError; still bounded by the function's retries). A reset more than 6 h away is a daily
 * cap: fail now with EMBEDDING_LIMIT, keeping `resumeAt` for the UI. The provider error is not passed
 * on as a cause (its request body holds the note's text).
 */
async function waitForEmbeddingLimit(ctx: Ctx, err: unknown, batchIndex: number): Promise<never> {
  const now = Date.now();
  const reset = rateLimitResetOf(err, now);
  const waitMs = reset ? Date.parse(reset.resetAt) - now : UNKNOWN_RESET_MS;
  const resumeAt = new Date(now + waitMs);
  console.warn(`[ingest-note] embedding rate limited for note ${ctx.noteId} batch ${batchIndex}; resumes at ${resumeAt.toISOString()}`);
  await Note.updateOne({ _id: ctx.noteId, userId: ctx.userId }, { $set: { stage: "waiting", resumeAt } });
  if (waitMs > MAX_WAIT_MS) throw new NonRetriableError("EMBEDDING_LIMIT: daily embedding limit reached");
  throw new RetryAfterError("EMBEDDING_LIMIT: embedding rate limited", resumeAt);
}

export async function finalizeStep(
  ctx: Ctx,
  version: number,
  result: { chunkCount: number; truncated: boolean },
): Promise<{ chunkCount: number } | null> {
  const note = await loadPending(ctx, version);
  if (!note) return null;
  const { chunkCount, truncated } = result;
  if (!isReindex(note)) {
    await Note.updateOne({ _id: ctx.noteId, userId: ctx.userId }, { $set: { stage: "finalizing" } });
  }

  // Never mark a note ready with chunks missing.
  const written = await Chunk.countDocuments({
    noteId: ctx.noteId,
    userId: ctx.userId,
    ingestVersion: version,
    chunkIndex: { $lt: chunkCount },
  });
  if (written !== chunkCount) {
    throw new NonRetriableError(`INTERNAL: expected ${chunkCount} chunks for v${version}, found ${written}`);
  }

  // Swap: drop every other version, plus any tail beyond this run's count.
  await Chunk.deleteMany({
    noteId: ctx.noteId,
    userId: ctx.userId,
    $or: [{ ingestVersion: { $ne: version } }, { ingestVersion: version, chunkIndex: { $gte: chunkCount } }],
  });
  const res = await Note.updateOne(
    { _id: ctx.noteId, userId: ctx.userId },
    {
      $set: { status: "ready", chunkCount, ingestVersion: version, embeddingModel: EMBEDDING_MODEL_ID, truncated },
      $unset: { stage: "", errorCode: "", errorMessage: "", resumeAt: "" },
    },
  );
  if (res.matchedCount === 0) {
    await purgeIfDeleted(ctx);
    return null;
  }
  await deleteArtifacts(ctx.noteId);
  return { chunkCount };
}

/**
 * Records a user-safe failure. A note that still has working chunks stays
 * "ready" (UI: "Last re-index failed"); otherwise it becomes "failed". Either
 * way the stage is cleared. Cleanup is scoped to the failed run's own version, so it
 * can never touch the live version or another run's chunks; with no known
 * version (failure inside prepare) nothing is deleted and the TTL clears
 * artifacts.
 */
export async function markFailed(noteId: string, err: unknown, userId?: string): Promise<void> {
  const code = errorCodeOf(err);
  const failedVersion = failedVersionOf(err);
  console.error(`[ingest-note] note ${noteId} failed with ${code} (version ${failedVersion ?? "unknown"}):`, err);
  await connectDB();
  const filter = userId ? { _id: noteId, userId } : { _id: noteId };
  const note = (await Note.findOne(filter)) as (NoteRecord & { userId: string }) | null;
  if (!note) return;
  if (failedVersion !== null && note.status === "ready" && (note.ingestVersion ?? 0) >= failedVersion) {
    // Verified tag and the failed version (or a newer one) is already live and
    // ready: a stale failure. This is the ONLY case that leaves the note as is.
    return;
  }

  const errorFields = { errorCode: code, errorMessage: INGEST_ERROR_MESSAGES[code] };
  // The stage is over either way; resumeAt (set while waiting) only still means something for EMBEDDING_LIMIT.
  const $unset = code === "EMBEDDING_LIMIT" ? { stage: "" } : { stage: "", resumeAt: "" };
  await Note.updateOne(filter, { $set: { status: isReindex(note) ? "ready" : "failed", ...errorFields }, $unset });
  // Only the failed run's own (never-live) version is cleaned up.
  if (failedVersion !== null && failedVersion > (note.ingestVersion ?? 0)) {
    await Chunk.deleteMany({ noteId, userId: note.userId, ingestVersion: failedVersion });
    await deleteArtifacts(noteId, failedVersion);
  }
}

// ---------------------------------------------------------------- function

type StepRunner = { run: (id: string, fn: () => Promise<unknown>) => Promise<unknown> };

export async function ingestNoteHandler({
  event,
  step,
}: {
  event: { data: NoteIngestRequestedData };
  step: StepRunner;
}) {
  const ctx: Ctx = { noteId: event.data.noteId, userId: event.data.userId };

  const prep = (await step.run("prepare", () => prepareStep(ctx))) as Awaited<ReturnType<typeof prepareStep>>;
  if (!prep) return { skipped: "note-missing" };
  const { version } = prep;
  try {
    return await runIngestSteps(ctx, version, step);
  } catch (err) {
    // step.run only rejects once a step is final (retries exhausted or
    // non-retriable). Tag the version so onFailure cleans up exactly what this
    // run wrote, keep the "CODE: detail" message prefix, and stay final.
    const message = err instanceof Error ? err.message : String(err);
    throw new NonRetriableError(`${message} [ingest-version=${version}]`, { cause: err });
  }
}

async function runIngestSteps(ctx: Ctx, version: number, step: StepRunner) {
  const ext = (await step.run("extract", () => extractStep(ctx, version))) as Awaited<ReturnType<typeof extractStep>>;
  if (!ext) return { skipped: "superseded" };

  const split = (await step.run("split", () => splitStep(ctx, version, ext.truncated))) as Awaited<
    ReturnType<typeof splitStep>
  >;
  if (!split) return { skipped: "superseded" };

  const batches = Math.ceil(split.chunkCount / EMBED_BATCH_SIZE);
  for (let i = 0; i < batches; i++) {
    const out = await step.run(`embed-batch-${i}`, () => embedBatchStep(ctx, version, i));
    if (!out) return { skipped: "superseded" };
  }

  const fin = await step.run("finalize", () => finalizeStep(ctx, version, split));
  if (!fin) return { skipped: "superseded" };
  return { version, chunkCount: split.chunkCount };
}

export async function ingestNoteOnFailure({
  event,
  error,
}: {
  event: { data: { event: { data: NoteIngestRequestedData } } };
  error: unknown;
}) {
  const data = event.data.event.data;
  await markFailed(data.noteId, error, data.userId);
}

export const ingestNoteFn = inngest.createFunction(
  {
    id: "ingest-note",
    retries: 3,
    concurrency: [{ key: "event.data.noteId", limit: 1 }, { limit: 3 }],
    // A duplicate event while a run is live is dropped: retry is only offered
    // on failed/empty notes and reindex is idempotent.
    singleton: { key: "event.data.noteId", mode: "skip" },
    cancelOn: [{ event: NOTE_DELETED, match: "data.noteId" }],
    onFailure: ingestNoteOnFailure,
    triggers: { event: NOTE_INGEST_REQUESTED },
  },
  ingestNoteHandler,
);
