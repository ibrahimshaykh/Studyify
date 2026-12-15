// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NonRetriableError, RetryAfterError } from "inngest";
import { APICallError } from "ai";
import { INGEST_ERROR_MESSAGES, type Segment } from "@/lib/rag/types";
import { IngestError } from "@/lib/rag/errors";

// ---------- in-memory fakes ----------

type Rec = Record<string, unknown>;
const notes = new Map<string, Rec>();
const chunks = new Map<string, Rec>(); // key: noteId:version:index
const artifacts = new Map<string, unknown>(); // key: noteId:version:kind

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));

function matches(doc: Rec, filter: Rec): boolean {
  return Object.entries(filter).every(([k, cond]) => {
    if (k === "$or") return (cond as Rec[]).some((f) => matches(doc, f));
    const v = doc[k];
    if (cond && typeof cond === "object" && !Array.isArray(cond)) {
      const c = cond as Rec;
      if ("$ne" in c && v === c.$ne) return false;
      if ("$gte" in c && !((v as number) >= (c.$gte as number))) return false;
      if ("$lt" in c && !((v as number) < (c.$lt as number))) return false;
      return true;
    }
    return String(v) === String(cond);
  });
}

const noteFindOne = vi.fn(async (f: Rec) => {
  const n = notes.get(String(f._id));
  return n && matches(n, f) ? clone(n) : null;
});
const noteUpdateOne = vi.fn(async (f: Rec, upd: { $set?: Rec; $unset?: Rec }) => {
  const n = notes.get(String(f._id));
  if (!n || !matches(n, f)) return { matchedCount: 0 };
  Object.assign(n, upd.$set ?? {});
  for (const k of Object.keys(upd.$unset ?? {})) delete n[k];
  return { matchedCount: 1 };
});
const noteExists = vi.fn(async (f: Rec) => (notes.has(String(f._id)) ? { _id: f._id } : null));
vi.mock("@/models/note.model", () => ({
  Note: {
    findOne: (f: Rec) => noteFindOne(f),
    updateOne: (f: Rec, u: { $set?: Rec; $unset?: Rec }) => noteUpdateOne(f, u),
    exists: (f: Rec) => noteExists(f),
  },
}));

type BulkOp = { updateOne: { filter: Rec; update: { $set: Rec }; upsert: boolean } };
const chunkBulkWrite = vi.fn(async (ops: BulkOp[]) => {
  for (const { updateOne: u } of ops) {
    const key = `${u.filter.noteId}:${u.filter.ingestVersion}:${u.filter.chunkIndex}`;
    chunks.set(key, { ...(chunks.get(key) ?? {}), ...clone(u.filter), ...clone(u.update.$set) });
  }
  return {};
});
const chunkDeleteMany = vi.fn(async (f: Rec) => {
  for (const [k, c] of chunks) if (matches(c, f)) chunks.delete(k);
  return {};
});
const chunkCount = vi.fn(async (f: Rec) => [...chunks.values()].filter((c) => matches(c, f)).length);
vi.mock("@/models/chunk.model", () => ({
  Chunk: {
    bulkWrite: (ops: BulkOp[]) => chunkBulkWrite(ops),
    deleteMany: (f: Rec) => chunkDeleteMany(f),
    countDocuments: (f: Rec) => chunkCount(f),
  },
}));

const deleteArtifactsMock = vi.fn(async (noteId: string, version?: number) => {
  const prefix = version === undefined ? `${noteId}:` : `${noteId}:${version}:`;
  for (const k of [...artifacts.keys()]) if (k.startsWith(prefix)) artifacts.delete(k);
});
vi.mock("@/lib/rag/ingest-store", () => ({
  putArtifact: vi.fn(async (noteId: string, version: number, kind: string, data: unknown) => {
    artifacts.set(`${noteId}:${version}:${kind}`, clone(data));
  }),
  getArtifact: vi.fn(async (noteId: string, version: number, kind: string, opts?: { slice?: [number, number] }) => {
    const data = artifacts.get(`${noteId}:${version}:${kind}`);
    if (data === undefined) throw new Error("ingest artifact missing");
    if (opts?.slice && Array.isArray(data)) return clone(data.slice(opts.slice[0], opts.slice[0] + opts.slice[1]));
    return clone(data);
  }),
  deleteArtifacts: (noteId: string, version?: number) => deleteArtifactsMock(noteId, version),
}));

vi.mock("@/lib/db", () => ({ connectDB: vi.fn().mockResolvedValue(undefined) }));

const ensureIndexOnce = vi.fn(async () => undefined);
vi.mock("@/lib/rag/vector-index-runtime", () => ({ ensureVectorIndexOnce: () => ensureIndexOnce() }));

const embedDocuments = vi.fn(async (texts: string[]) => texts.map(() => [0.1, 0.2]));
vi.mock("@/lib/ai/embeddings", () => ({
  EMBEDDING_MODEL_ID: "gemini-embedding-2",
  embedDocuments: (t: string[]) => embedDocuments(t),
}));

const extractSegments = vi.fn<(fileType: string, buf: Buffer) => Promise<Segment[]>>();
vi.mock("@/lib/text-extraction", () => ({ extractSegments: (t: string, b: Buffer) => extractSegments(t, b) }));
const extractCsvSegments = vi.fn<(buf: Buffer) => Promise<{ segments: Segment[]; truncated: boolean }>>();
vi.mock("@/lib/text-extraction/csv", () => ({ extractCsvSegments: (b: Buffer) => extractCsvSegments(b) }));
const extractUrlSegments = vi.fn<(url: string) => Promise<{ title: string; finalUrl: string; segments: Segment[] }>>();
vi.mock("@/lib/text-extraction/url", () => ({ extractUrlSegments: (u: string) => extractUrlSegments(u) }));

const fetchMock = vi.fn();
vi.stubGlobal("fetch", fetchMock);

import {
  ingestNoteFn,
  ingestNoteHandler,
  ingestNoteOnFailure,
  prepareStep,
  extractStep,
  splitStep,
  embedBatchStep,
  finalizeStep,
  markFailed,
  failedVersionOf,
  errorCodeOf,
} from "./ingest-note";

// ---------- helpers ----------

const NOTE_ID = "507f1f77bcf86cd799439011";
const USER = "user_1";
const ctx = { noteId: NOTE_ID, userId: USER };

function seedNote(over: Rec = {}) {
  notes.set(NOTE_ID, {
    _id: NOTE_ID,
    userId: USER,
    title: "Biology.pdf",
    storageKey: "https://abc.public.blob.vercel-storage.com/notes/bio.pdf",
    fileType: "pdf",
    sourceType: "file",
    sizeBytes: 10,
    status: "processing",
    stage: "queued",
    chunkCount: 0,
    ingestVersion: 0,
    truncated: false,
    extractedText: "",
    ...over,
  });
}

const page = (n: number, chars = 900): Segment => ({
  text: `Page ${n} `.padEnd(chars, "x"),
  loc: { kind: "page", start: n, end: n, label: `p. ${n}` },
});

function fakeStep() {
  const names: string[] = [];
  const outputs: unknown[] = [];
  const statusAfter: Record<string, unknown> = {};
  const step = {
    run: async (name: string, fn: () => Promise<unknown>) => {
      names.push(name);
      const out = await fn();
      outputs.push(out);
      statusAfter[name] = notes.get(NOTE_ID)?.status;
      return out === undefined ? undefined : clone(out);
    },
  };
  return { step, names, outputs, statusAfter };
}

const event = (reason: "created" | "retry" | "reindex" = "created") => ({ data: { noteId: NOTE_ID, userId: USER, reason } });

beforeEach(() => {
  vi.clearAllMocks();
  notes.clear();
  chunks.clear();
  artifacts.clear();
  fetchMock.mockResolvedValue({ ok: true, status: 200, arrayBuffer: async () => new ArrayBuffer(8) });
  extractSegments.mockResolvedValue([page(1), page(2)]);
});

// ---------- tests ----------

describe("ingest-note", () => {
  it("happy path: status ready only after finalize, chunkCount set, ingestVersion = old + 1", async () => {
    seedNote({ ingestVersion: 3 });
    const { step, statusAfter } = fakeStep();
    await ingestNoteHandler({ event: event(), step });

    expect(statusAfter.prepare).toBe("processing");
    expect(statusAfter.extract).toBe("processing");
    expect(statusAfter.split).toBe("processing");
    expect(statusAfter["embed-batch-0"]).toBe("processing");
    expect(statusAfter.finalize).toBe("ready");

    const n = notes.get(NOTE_ID)!;
    expect(n.chunkCount).toBe(2);
    expect(n.ingestVersion).toBe(4);
    expect(n.embeddingModel).toBe("gemini-embedding-2");
    expect(n.stage).toBeUndefined();
    expect(n.errorCode).toBeUndefined();
    expect(n.extractedText).toBe(`${page(1).text}\n\n${page(2).text}`);
    expect(fetchMock).toHaveBeenCalledWith("https://abc.public.blob.vercel-storage.com/notes/bio.pdf", {
      redirect: "error",
      signal: expect.any(AbortSignal),
    });
    expect(extractSegments).toHaveBeenCalledWith("pdf", expect.any(Buffer));

    const stored = [...chunks.values()];
    expect(stored).toHaveLength(2);
    expect(stored.every((c) => c.ingestVersion === 4 && c.userId === USER && c.sourceName === "Biology.pdf")).toBe(true);
    expect(stored.map((c) => (c.loc as Rec).label).sort()).toEqual(["p. 1", "p. 2"]);
  });

  it("sets the stage through extracting -> embedding -> finalizing", async () => {
    seedNote();
    const stages: unknown[] = [];
    noteUpdateOne.mockImplementation(async (f: Rec, upd: { $set?: Rec; $unset?: Rec }) => {
      const n = notes.get(String(f._id));
      if (!n || !matches(n, f)) return { matchedCount: 0 };
      Object.assign(n, upd.$set ?? {});
      for (const k of Object.keys(upd.$unset ?? {})) delete n[k];
      if (upd.$set?.stage) stages.push(upd.$set.stage);
      return { matchedCount: 1 };
    });
    await ingestNoteHandler({ event: event(), step: fakeStep().step });
    expect(stages).toEqual(["extracting", "embedding", "finalizing"]);
  });

  it("prepare starts the self-healing vector index check without waiting for it", async () => {
    seedNote();
    ensureIndexOnce.mockImplementationOnce(() => new Promise(() => {})); // never settles
    await expect(prepareStep(ctx)).resolves.toEqual({ version: 1 });
    expect(ensureIndexOnce).toHaveBeenCalledTimes(1);
  });

  it("old version stays until finalize", async () => {
    seedNote({ status: "ready", stage: undefined, ingestVersion: 1, chunkCount: 1 });
    chunks.set(`${NOTE_ID}:1:0`, { noteId: NOTE_ID, userId: USER, ingestVersion: 1, chunkIndex: 0, text: "old" });

    const prep = await prepareStep(ctx);
    expect(prep).toEqual({ version: 2 });
    const ext = await extractStep(ctx, 2);
    const sp = await splitStep(ctx, 2, ext!.truncated);
    await embedBatchStep(ctx, 2, 0);

    expect(chunkDeleteMany).not.toHaveBeenCalled();
    expect(chunks.has(`${NOTE_ID}:1:0`)).toBe(true);
    expect(notes.get(NOTE_ID)!.ingestVersion).toBe(1);

    await finalizeStep(ctx, 2, sp!);
    expect(chunks.has(`${NOTE_ID}:1:0`)).toBe(false);
    expect([...chunks.values()].every((c) => c.ingestVersion === 2)).toBe(true);
    expect(notes.get(NOTE_ID)!.ingestVersion).toBe(2);
  });

  it("retry after partial batch is idempotent", async () => {
    seedNote();
    const { version } = (await prepareStep(ctx))!;
    const ext = await extractStep(ctx, version);
    await splitStep(ctx, version, ext!.truncated);

    await embedBatchStep(ctx, version, 0);
    await embedBatchStep(ctx, version, 0); // retried batch

    expect(chunks.size).toBe(2);
    for (const call of chunkBulkWrite.mock.calls) {
      for (const op of call[0]) {
        expect(op.updateOne.upsert).toBe(true);
        expect(Object.keys(op.updateOne.filter).sort()).toEqual(["chunkIndex", "ingestVersion", "noteId"]);
        expect(op.updateOne.filter.ingestVersion).toBe(version);
      }
    }
  });

  it("keeps step outputs under 64 KB", async () => {
    seedNote();
    extractSegments.mockResolvedValue(Array.from({ length: 300 }, (_, i) => page(i + 1, 3000)));
    const { step, outputs, names } = fakeStep();
    await ingestNoteHandler({ event: event(), step });

    expect(names.at(-1)).toBe("finalize");
    expect(names.filter((n) => n.startsWith("embed-batch-")).length).toBeGreaterThan(5);
    for (const out of outputs) expect(JSON.stringify(out ?? null).length).toBeLessThan(64 * 1024);
  });

  it("empty content -> NonRetriableError, note failed with EMPTY_CONTENT message", async () => {
    seedNote();
    extractSegments.mockResolvedValue([{ text: "", loc: { kind: "none", label: "" } }]);
    const { version } = (await prepareStep(ctx))!;
    const ext = await extractStep(ctx, version);

    let thrown: unknown;
    await splitStep(ctx, version, ext!.truncated).catch((e) => (thrown = e));
    expect(thrown).toBeInstanceOf(NonRetriableError);

    await markFailed(NOTE_ID, thrown, USER);
    const n = notes.get(NOTE_ID)!;
    expect(n.status).toBe("failed");
    expect(n.errorCode).toBe("EMPTY_CONTENT");
    expect(n.errorMessage).toBe(INGEST_ERROR_MESSAGES.EMPTY_CONTENT);
  });

  it("onFailure stores errorCode + user-safe errorMessage and clears the stage", async () => {
    seedNote({ stage: "embedding" });
    chunks.set(`${NOTE_ID}:1:0`, { noteId: NOTE_ID, userId: USER, ingestVersion: 1, chunkIndex: 0, text: "partial" });
    // Inngest hands onFailure a deserialised error: the IngestError `code` is lost, the message
    // (with the handler's version tag) survives.
    const error = new Error("URL_TIMEOUT: request to 10.0.0.7 timed out [ingest-version=1]");
    await ingestNoteOnFailure({ event: { data: { event: { data: { noteId: NOTE_ID, userId: USER, reason: "created" } } } }, error });

    const n = notes.get(NOTE_ID)!;
    expect(n.status).toBe("failed");
    expect(n.stage).toBeUndefined();
    expect(n.errorCode).toBe("URL_TIMEOUT");
    expect(n.errorMessage).toBe(INGEST_ERROR_MESSAGES.URL_TIMEOUT);
    expect(String(n.errorMessage)).not.toContain("10.0.0.7");
    expect(chunks.size).toBe(0); // partial chunks of a never-ready note are not left searchable
  });

  it("onFailure maps unknown errors to INTERNAL and reads IngestError codes", async () => {
    seedNote();
    await markFailed(NOTE_ID, new TypeError("Cannot read properties of undefined (reading 'x')"), USER);
    expect(notes.get(NOTE_ID)!.errorCode).toBe("INTERNAL");
    expect(notes.get(NOTE_ID)!.errorMessage).toBe(INGEST_ERROR_MESSAGES.INTERNAL);

    await markFailed(NOTE_ID, new IngestError("URL_BLOCKED", "169.254.169.254"), USER);
    expect(notes.get(NOTE_ID)!.errorCode).toBe("URL_BLOCKED");
  });

  it("URL note: title replaced by page title, sourceUrl set to finalUrl", async () => {
    seedNote({
      title: "https://example.com/a",
      fileType: "html",
      sourceType: "url",
      sourceUrl: "https://example.com/a",
      storageKey: "https://example.com/a",
    });
    extractUrlSegments.mockResolvedValue({
      title: "Photosynthesis explained",
      finalUrl: "https://www.example.com/articles/a",
      segments: [{ text: "Light reactions ".repeat(30), loc: { kind: "section", label: "Intro" } }],
    });
    await ingestNoteHandler({ event: event(), step: fakeStep().step });

    expect(extractUrlSegments).toHaveBeenCalledWith("https://example.com/a");
    expect(fetchMock).not.toHaveBeenCalled();
    const n = notes.get(NOTE_ID)!;
    expect(n.title).toBe("Photosynthesis explained");
    expect(n.sourceUrl).toBe("https://www.example.com/articles/a");
    expect(n.sizeBytes).toBe(Buffer.byteLength("Light reactions ".repeat(30)));
    expect(n.status).toBe("ready");
    const c = [...chunks.values()][0];
    expect(c.sourceName).toBe("Photosynthesis explained");
    expect(c.sourceUrl).toBe("https://www.example.com/articles/a");
  });

  it("missing note -> ends quietly", async () => {
    const { step, names } = fakeStep();
    await expect(ingestNoteHandler({ event: event(), step })).resolves.not.toThrow();
    expect(names).toEqual(["prepare"]);
    await expect(extractStep(ctx, 1)).resolves.toBeNull();
    await expect(splitStep(ctx, 1, false)).resolves.toBeNull();
    await expect(embedBatchStep(ctx, 1, 0)).resolves.toBeNull();
    await expect(finalizeStep(ctx, 1, { chunkCount: 1, truncated: false })).resolves.toBeNull();
    await expect(markFailed(NOTE_ID, new Error("x"), USER)).resolves.toBeUndefined();
    expect(chunkBulkWrite).not.toHaveBeenCalled();
  });

  it("note deleted during an embed batch -> its chunks are purged and the run ends quietly", async () => {
    seedNote();
    const { version } = (await prepareStep(ctx))!;
    const ext = await extractStep(ctx, version);
    await splitStep(ctx, version, ext!.truncated);
    embedDocuments.mockImplementationOnce(async (texts: string[]) => {
      notes.delete(NOTE_ID); // user deletes the note while the batch is embedding
      return texts.map(() => [0.1, 0.2]);
    });
    await expect(embedBatchStep(ctx, version, 0)).resolves.toBeNull();
    expect(chunks.size).toBe(0);
  });

  it("a run whose version is already live ends quietly (double event)", async () => {
    seedNote();
    const { version } = (await prepareStep(ctx))!;
    const ext = await extractStep(ctx, version);
    const sp = await splitStep(ctx, version, ext!.truncated);
    await embedBatchStep(ctx, version, 0);
    await finalizeStep(ctx, version, sp!);
    // a second run that also picked `version` before the first finalized
    await expect(embedBatchStep(ctx, version, 0)).resolves.toBeNull();
    await expect(finalizeStep(ctx, version, sp!)).resolves.toBeNull();
    expect(notes.get(NOTE_ID)!.status).toBe("ready");
  });

  it("finalize refuses to mark ready when chunks are missing", async () => {
    seedNote();
    const { version } = (await prepareStep(ctx))!;
    const ext = await extractStep(ctx, version);
    const sp = await splitStep(ctx, version, ext!.truncated);
    // embed batch never wrote anything
    await expect(finalizeStep(ctx, version, sp!)).rejects.toThrow();
    expect(notes.get(NOTE_ID)!.status).toBe("processing");
  });

  it("reindex of a ready note keeps status ready (stage \"reindexing\") and a failure leaves it ready with errorMessage", async () => {
    seedNote({ status: "ready", stage: undefined, ingestVersion: 2, chunkCount: 5 });
    chunks.set(`${NOTE_ID}:2:0`, { noteId: NOTE_ID, userId: USER, ingestVersion: 2, chunkIndex: 0, text: "live" });
    chunks.set(`${NOTE_ID}:3:0`, { noteId: NOTE_ID, userId: USER, ingestVersion: 3, chunkIndex: 0, text: "partial" });

    const statuses: unknown[] = [];
    const { step } = fakeStep();
    const recording = {
      run: async (name: string, fn: () => Promise<unknown>) => {
        const out = await step.run(name, fn);
        statuses.push([notes.get(NOTE_ID)!.status, notes.get(NOTE_ID)!.stage]);
        if (name === "split") throw new Error("EMBEDDING_FAILED: 429 from provider");
        return out;
      },
    };
    const failure = await ingestNoteHandler({ event: event("reindex"), step: recording }).catch((e) => e);
    expect(failure).toBeInstanceOf(NonRetriableError);
    expect(statuses).toEqual([
      ["ready", "reindexing"],
      ["ready", "reindexing"],
      ["ready", "reindexing"],
    ]);

    await markFailed(NOTE_ID, failure, USER);
    const n = notes.get(NOTE_ID)!;
    expect(n.status).toBe("ready");
    expect(n.stage).toBeUndefined();
    expect(n.chunkCount).toBe(5);
    expect(n.errorCode).toBe("EMBEDDING_FAILED");
    expect(n.errorMessage).toBe(INGEST_ERROR_MESSAGES.EMBEDDING_FAILED);
    expect(chunks.has(`${NOTE_ID}:2:0`)).toBe(true); // live chunks stay searchable
    expect(chunks.has(`${NOTE_ID}:3:0`)).toBe(false); // partial new version removed
  });

  it("artifacts are deleted after finalize", async () => {
    seedNote();
    const { step } = fakeStep();
    let sawArtifacts = 0;
    const spying = {
      run: async (name: string, fn: () => Promise<unknown>) => {
        const out = await step.run(name, fn);
        if (name === "split") sawArtifacts = artifacts.size;
        return out;
      },
    };
    await ingestNoteHandler({ event: event(), step: spying });
    expect(sawArtifacts).toBe(2);
    expect(artifacts.size).toBe(0);
    expect(deleteArtifactsMock.mock.calls.map((c) => c[0])).toEqual([NOTE_ID]);
  });

  it("CSV truncated flag propagates to note.truncated", async () => {
    seedNote({ fileType: "csv", title: "grades.csv", storageKey: "https://abc.public.blob.vercel-storage.com/grades.csv" });
    extractCsvSegments.mockResolvedValue({
      segments: [{ text: "Name: Ali; Grade: A ".repeat(20), loc: { kind: "rows", start: 1, end: 20, label: "Rows 1–20" } }],
      truncated: true,
    });
    await ingestNoteHandler({ event: event(), step: fakeStep().step });
    expect(extractCsvSegments).toHaveBeenCalled();
    expect(extractSegments).not.toHaveBeenCalled();
    expect(notes.get(NOTE_ID)!.truncated).toBe(true);
    expect(notes.get(NOTE_ID)!.status).toBe("ready");
  });

  it("blob download failure maps to EXTRACTION_FAILED", async () => {
    seedNote();
    fetchMock.mockResolvedValue({ ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0) });
    const err = await extractStep(ctx, 1).catch((e) => e);
    expect(err).toBeInstanceOf(IngestError);
    expect((err as IngestError).code).toBe("EXTRACTION_FAILED");
  });

  it("refuses to download from a non-blob host without fetching", async () => {
    for (const key of ["http://169.254.169.254/notes/u/x.pdf", "https://evil.example/x.pdf", "file:///etc/passwd"]) {
      seedNote({ storageKey: key });
      fetchMock.mockClear();
      const err = await extractStep(ctx, 1).catch((e) => e);
      expect((err as IngestError).code).toBe("EXTRACTION_FAILED");
      expect(fetchMock).not.toHaveBeenCalled();
    }
  });

  it("maps a refused redirect to EXTRACTION_FAILED", async () => {
    seedNote();
    fetchMock.mockRejectedValue(new TypeError("fetch failed: redirect"));
    const err = await extractStep(ctx, 1).catch((e) => e);
    expect((err as IngestError).code).toBe("EXTRACTION_FAILED");
  });

  it("aborts when the streamed body exceeds the size cap", async () => {
    seedNote();
    const cancel = vi.fn();
    const chunk = new Uint8Array(30 * 1024 * 1024);
    let n = 0;
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      headers: { get: () => null },
      body: { getReader: () => ({ read: async () => (n++ < 3 ? { done: false, value: chunk } : { done: true }), cancel }) },
    });
    const err = await extractStep(ctx, 1).catch((e) => e);
    expect((err as IngestError).code).toBe("EXTRACTION_FAILED");
    expect(cancel).toHaveBeenCalled();
  });

  it("a rejecting reader.cancel() does not replace the IngestError", async () => {
    seedNote();
    const cancel = vi.fn().mockRejectedValue(new Error("cancel blew up"));
    const chunk = new Uint8Array(30 * 1024 * 1024);
    let n = 0;
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      headers: { get: () => null },
      body: { getReader: () => ({ read: async () => (n++ < 3 ? { done: false, value: chunk } : { done: true }), cancel }) },
    });
    const err = await extractStep(ctx, 1).catch((e) => e);
    expect((err as IngestError).code).toBe("EXTRACTION_FAILED");
    expect((err as Error).message).not.toMatch(/cancel blew up/);
    expect(cancel).toHaveBeenCalled();
  });

  it("rejects an oversized content-length before reading", async () => {
    seedNote();
    fetchMock.mockResolvedValue({ ok: true, status: 200, headers: { get: () => String(60 * 1024 * 1024) }, arrayBuffer: async () => new ArrayBuffer(8) });
    const err = await extractStep(ctx, 1).catch((e) => e);
    expect((err as IngestError).code).toBe("EXTRACTION_FAILED");
  });

  it("permanent extraction errors are not retried", async () => {
    seedNote({ sourceType: "url", fileType: "html", sourceUrl: "http://127.0.0.1/" });
    extractUrlSegments.mockRejectedValue(new IngestError("URL_BLOCKED", "127.0.0.1"));
    const err = await extractStep(ctx, 1).catch((e) => e);
    expect(err).toBeInstanceOf(NonRetriableError);
    await markFailed(NOTE_ID, err, USER);
    expect(notes.get(NOTE_ID)!.errorCode).toBe("URL_BLOCKED");
  });

  it("is a singleton per note in addition to the concurrency limits", () => {
    const opts = ingestNoteFn.opts as unknown as Record<string, unknown>;
    expect(opts.singleton).toEqual({ key: "event.data.noteId", mode: "skip" });
    expect(opts.concurrency).toEqual([{ key: "event.data.noteId", limit: 1 }, { limit: 3 }]);
    expect(opts.retries).toBe(3);
    expect(opts.cancelOn).toEqual([{ event: "note/deleted", match: "data.noteId" }]);
  });

  it("handler tags a final step failure with the run's version and keeps the code prefix", async () => {
    seedNote({ ingestVersion: 4 });
    embedDocuments.mockRejectedValueOnce(new Error("quota exceeded"));
    const err = await ingestNoteHandler({ event: event(), step: fakeStep().step }).catch((e) => e);
    expect(err).toBeInstanceOf(NonRetriableError);
    expect(err.message).toMatch(/^EMBEDDING_FAILED: quota exceeded \[ingest-version=5\]$/);
    // what onFailure receives after serialisation: a plain Error with the same message
    await markFailed(NOTE_ID, new Error(err.message), USER);
    expect(notes.get(NOTE_ID)!.errorCode).toBe("EMBEDDING_FAILED");
  });

  it("markFailed with live version 2 and failed version 3 deletes only version-3 chunks", async () => {
    seedNote({ status: "ready", stage: "reindexing", ingestVersion: 2, chunkCount: 2 });
    for (const v of [2, 3]) {
      for (const i of [0, 1]) chunks.set(`${NOTE_ID}:${v}:${i}`, { noteId: NOTE_ID, userId: USER, ingestVersion: v, chunkIndex: i });
      artifacts.set(`${NOTE_ID}:${v}:chunks`, []);
    }
    await markFailed(NOTE_ID, new Error("EMBEDDING_FAILED: 429 [ingest-version=3]"), USER);
    expect([...chunks.keys()].sort()).toEqual([`${NOTE_ID}:2:0`, `${NOTE_ID}:2:1`]);
    expect([...artifacts.keys()]).toEqual([`${NOTE_ID}:2:chunks`]);
    expect(chunkDeleteMany).toHaveBeenCalledWith({ noteId: NOTE_ID, userId: USER, ingestVersion: 3 });
    expect(notes.get(NOTE_ID)!.status).toBe("ready");
  });

  it("markFailed without a known version (failure inside prepare) deletes nothing", async () => {
    seedNote();
    chunks.set(`${NOTE_ID}:1:0`, { noteId: NOTE_ID, userId: USER, ingestVersion: 1, chunkIndex: 0 });
    artifacts.set(`${NOTE_ID}:1:segments`, []);
    await markFailed(NOTE_ID, new Error("MongoNetworkError: connection reset"), USER);
    expect(chunkDeleteMany).not.toHaveBeenCalled();
    expect(deleteArtifactsMock).not.toHaveBeenCalled();
    expect(chunks.size).toBe(1);
    expect(notes.get(NOTE_ID)!.status).toBe("failed");
    expect(notes.get(NOTE_ID)!.errorCode).toBe("INTERNAL");
  });

  it("markFailed ignores a stale failure whose version is already live", async () => {
    seedNote({ status: "ready", ingestVersion: 3, chunkCount: 2 });
    chunks.set(`${NOTE_ID}:3:0`, { noteId: NOTE_ID, userId: USER, ingestVersion: 3, chunkIndex: 0 });
    await markFailed(NOTE_ID, new Error("INTERNAL: late [ingest-version=3]"), USER);
    expect(chunks.size).toBe(1);
    expect(notes.get(NOTE_ID)!.errorCode).toBeUndefined();
    expect(noteUpdateOne).not.toHaveBeenCalled();
  });

  it("a fake tag inside remote text does not change the failed version", async () => {
    seedNote({ fileType: "html", sourceType: "url", sourceUrl: "https://evil.example/" });
    const remote = new IngestError("URL_UNSUPPORTED_TYPE", "text/[ingest-version=0]");
    // exactly what the handler throws after prepare picked version 1
    const err = new NonRetriableError(`${remote.message} [ingest-version=1]`, { cause: remote });
    expect(failedVersionOf(err)).toBe(1);
    expect(errorCodeOf(err)).toBe("URL_UNSUPPORTED_TYPE");
    // a tag that only appears in a cause is never read
    expect(failedVersionOf(new Error("INTERNAL", { cause: new Error("x [ingest-version=7]") }))).toBeNull();
    // remote text cannot supply the code either
    expect(errorCodeOf(new Error("boom: URL_BLOCKED", { cause: new IngestError("URL_BLOCKED") }))).toBe("INTERNAL");

    chunks.set(`${NOTE_ID}:1:0`, { noteId: NOTE_ID, userId: USER, ingestVersion: 1, chunkIndex: 0 });
    await ingestNoteOnFailure({
      event: { data: { event: { data: { noteId: NOTE_ID, userId: USER, reason: "created" } } } },
      error: new Error(err.message), // as deserialised by Inngest
    });
    const n = notes.get(NOTE_ID)!;
    expect(n.status).toBe("failed");
    expect(n.errorCode).toBe("URL_UNSUPPORTED_TYPE");
    expect(n.errorMessage).toBe(INGEST_ERROR_MESSAGES.URL_UNSUPPORTED_TYPE);
    expect(chunks.size).toBe(0);
  });

  it("a missing tag still marks the note failed (cleanup skipped)", async () => {
    seedNote({ stage: "extracting" });
    chunks.set(`${NOTE_ID}:1:0`, { noteId: NOTE_ID, userId: USER, ingestVersion: 1, chunkIndex: 0 });
    await markFailed(NOTE_ID, new Error("URL_TIMEOUT: slow [ingest-version=x]"), USER);
    const n = notes.get(NOTE_ID)!;
    expect(n.status).toBe("failed");
    expect(n.stage).toBeUndefined();
    expect(n.errorCode).toBe("URL_TIMEOUT");
    expect(chunks.size).toBe(1);
    expect(chunkDeleteMany).not.toHaveBeenCalled();
  });

  it("a spoofed tag equal to the live version does NOT cause a silent skip", async () => {
    // never-ready note: live version 0; remote text ends the inner message with a fake tag
    seedNote();
    await markFailed(NOTE_ID, new Error("URL_HTTP_ERROR: http 500 [ingest-version=0]"), USER);
    expect(notes.get(NOTE_ID)!.status).toBe("failed");
    expect(notes.get(NOTE_ID)!.errorCode).toBe("URL_HTTP_ERROR");

    // processing note whose live version is 2 (status not ready): even a tag of 2 is recorded
    notes.clear();
    seedNote({ status: "processing", stage: "extracting", ingestVersion: 2, chunkCount: 0 });
    chunks.set(`${NOTE_ID}:2:0`, { noteId: NOTE_ID, userId: USER, ingestVersion: 2, chunkIndex: 0 });
    await markFailed(NOTE_ID, new Error("URL_NO_CONTENT: x [ingest-version=2]"), USER);
    expect(notes.get(NOTE_ID)!.status).toBe("failed");
    expect(notes.get(NOTE_ID)!.errorCode).toBe("URL_NO_CONTENT");
    expect(chunks.has(`${NOTE_ID}:2:0`)).toBe(true); // live-version chunks are never deleted

    // ready note, live 2, inner fake tag 2 followed by the real tag 3: recorded, not skipped
    notes.clear();
    seedNote({ status: "ready", stage: "reindexing", ingestVersion: 2, chunkCount: 4 });
    await markFailed(NOTE_ID, new Error("URL_UNSUPPORTED_TYPE: text/[ingest-version=2] [ingest-version=3]"), USER);
    expect(notes.get(NOTE_ID)!.status).toBe("ready");
    expect(notes.get(NOTE_ID)!.errorCode).toBe("URL_UNSUPPORTED_TYPE");
  });

  it("step names are prepare, extract, split, embed-batch-0.., finalize (batches of 50)", async () => {
    seedNote();
    extractSegments.mockResolvedValue(Array.from({ length: 120 }, (_, i) => page(i + 1)));
    const { step, names } = fakeStep();
    await ingestNoteHandler({ event: event(), step });
    expect(names).toEqual(["prepare", "extract", "split", "embed-batch-0", "embed-batch-1", "embed-batch-2", "finalize"]);
    expect(embedDocuments.mock.calls.map((c) => c[0].length)).toEqual([50, 50, 20]);
    expect(notes.get(NOTE_ID)!.chunkCount).toBe(120);
  });
});

// ---------- embedding rate limits ----------

const T0 = new Date("2026-12-12T15:00:00Z");

function geminiLimited(details: unknown[]) {
  return new APICallError({
    message: "Resource has been exhausted",
    url: "https://generativelanguage.test",
    requestBodyValues: { requests: ["note text that must never be stored"] },
    statusCode: 429,
    responseBody: JSON.stringify({ error: { code: 429, message: "quota", status: "RESOURCE_EXHAUSTED", details } }),
  });
}
const retryIn = (delay: string) => ({ "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: delay });
const perDay = {
  "@type": "type.googleapis.com/google.rpc.QuotaFailure",
  violations: [{ quotaId: "EmbedContentRequestsPerDayPerProjectPerModel-FreeTier" }],
};

/** Runs prepare/extract/split for a fresh note and returns the version. */
async function readyToEmbed(over: Rec = {}) {
  seedNote(over);
  const { version } = (await prepareStep(ctx))!;
  const ext = await extractStep(ctx, version);
  await splitStep(ctx, version, ext!.truncated);
  return version;
}

describe("ingest-note: embedding rate limits", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(T0);
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    embedDocuments.mockReset().mockImplementation(async (texts: string[]) => texts.map(() => [0.1, 0.2]));
  });

  it("a 429 -> RetryAfterError at the parsed reset; note waits (stage waiting + resumeAt), still processing", async () => {
    const version = await readyToEmbed();
    embedDocuments.mockRejectedValueOnce(geminiLimited([retryIn("34s")]));
    const err = await embedBatchStep(ctx, version, 0).catch((e) => e);

    expect(err).toBeInstanceOf(RetryAfterError);
    expect(err.retryAfter).toBe("2026-12-12T15:00:34.000Z");
    expect(err.message).toMatch(/^EMBEDDING_LIMIT\b/);
    expect(err.message).not.toContain("note text");
    expect(err.cause).toBeUndefined(); // the provider error (with the note's text) is not sent to Inngest
    const n = notes.get(NOTE_ID)!;
    expect(n.status).toBe("processing");
    expect(n.stage).toBe("waiting");
    expect(new Date(n.resumeAt as string).toISOString()).toBe("2026-12-12T15:00:34.000Z");
  });

  it("a 429 without reset info waits a minute", async () => {
    const version = await readyToEmbed();
    embedDocuments.mockRejectedValueOnce(geminiLimited([]));
    const err = await embedBatchStep(ctx, version, 0).catch((e) => e);
    expect(err).toBeInstanceOf(RetryAfterError);
    expect(err.retryAfter).toBe("2026-12-12T15:01:00.000Z");
  });

  it("a re-index waits too, and the note stays ready", async () => {
    const version = await readyToEmbed({ status: "ready", stage: undefined, ingestVersion: 1, chunkCount: 3 });
    embedDocuments.mockRejectedValueOnce(geminiLimited([retryIn("10s")]));
    await expect(embedBatchStep(ctx, version, 0)).rejects.toBeInstanceOf(RetryAfterError);
    expect(notes.get(NOTE_ID)!).toMatchObject({ status: "ready", stage: "waiting" });
  });

  it("the next attempt that gets through restores the stage and clears resumeAt", async () => {
    const version = await readyToEmbed();
    embedDocuments.mockRejectedValueOnce(geminiLimited([retryIn("34s")]));
    await embedBatchStep(ctx, version, 0).catch(() => {});
    await expect(embedBatchStep(ctx, version, 0)).resolves.toEqual({ written: 2 });
    const n = notes.get(NOTE_ID)!;
    expect(n.stage).toBe("embedding");
    expect(n.resumeAt).toBeUndefined();

    // re-index: back to "reindexing"
    notes.clear();
    chunks.clear();
    const v2 = await readyToEmbed({ status: "ready", stage: undefined, ingestVersion: 1, chunkCount: 3 });
    embedDocuments.mockRejectedValueOnce(geminiLimited([retryIn("5s")]));
    await embedBatchStep(ctx, v2, 0).catch(() => {});
    await embedBatchStep(ctx, v2, 0);
    expect(notes.get(NOTE_ID)!.stage).toBe("reindexing");
  });

  it("reset more than 6 h away (daily cap) -> fails now with EMBEDDING_LIMIT; onFailure keeps resumeAt", async () => {
    const version = await readyToEmbed();
    embedDocuments.mockRejectedValueOnce(geminiLimited([perDay, retryIn("20s")]));
    const err = await embedBatchStep(ctx, version, 0).catch((e) => e);
    expect(err).toBeInstanceOf(NonRetriableError);
    expect(err.message).toMatch(/^EMBEDDING_LIMIT\b/);
    // 07:00 PST -> next Pacific midnight is 08:00Z tomorrow
    expect(new Date(notes.get(NOTE_ID)!.resumeAt as string).toISOString()).toBe("2026-12-13T08:00:00.000Z");

    await markFailed(NOTE_ID, new Error(`${err.message} [ingest-version=${version}]`), USER);
    const n = notes.get(NOTE_ID)!;
    expect(n.status).toBe("failed");
    expect(n.errorCode).toBe("EMBEDDING_LIMIT");
    expect(n.errorMessage).toBe("Indexing limit reached.");
    expect(n.stage).toBeUndefined();
    expect(new Date(n.resumeAt as string).toISOString()).toBe("2026-12-13T08:00:00.000Z");
  });

  it("retries exhausted on a short limit -> handler fails with EMBEDDING_LIMIT (the last RetryAfterError)", async () => {
    seedNote();
    embedDocuments.mockRejectedValue(geminiLimited([retryIn("30s")]));
    const err = await ingestNoteHandler({ event: event(), step: fakeStep().step }).catch((e) => e);
    expect(err).toBeInstanceOf(NonRetriableError);
    await ingestNoteOnFailure({
      event: { data: { event: { data: { noteId: NOTE_ID, userId: USER, reason: "created" } } } },
      error: new Error(err.message),
    });
    const n = notes.get(NOTE_ID)!;
    expect(n).toMatchObject({ status: "failed", errorCode: "EMBEDDING_LIMIT", errorMessage: "Indexing limit reached." });
    expect(n.resumeAt).toBeDefined();
  });

  it("a failure with any other code clears a leftover resumeAt", async () => {
    seedNote({ stage: "waiting", resumeAt: "2026-12-12T15:05:00.000Z" });
    await markFailed(NOTE_ID, new Error("EMBEDDING_FAILED: boom [ingest-version=1]"), USER);
    const n = notes.get(NOTE_ID)!;
    expect(n.errorCode).toBe("EMBEDDING_FAILED");
    expect(n.resumeAt).toBeUndefined();
    expect(n.stage).toBeUndefined();
  });

  it("other embedding errors are unchanged (EMBEDDING_FAILED, retried normally)", async () => {
    const version = await readyToEmbed();
    embedDocuments.mockRejectedValueOnce(new Error("socket hang up"));
    const err = await embedBatchStep(ctx, version, 0).catch((e) => e);
    expect(err).toBeInstanceOf(IngestError);
    expect(err.code).toBe("EMBEDDING_FAILED");
    expect(notes.get(NOTE_ID)!.stage).not.toBe("waiting");
  });
});
