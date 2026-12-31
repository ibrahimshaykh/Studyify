import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { Types } from "mongoose";
import { APICallError } from "ai";

const embedQueryMock = vi.fn();
vi.mock("@/lib/ai/embeddings", () => ({ embedQuery: (...a: unknown[]) => embedQueryMock(...a) }));

const aggregateMock = vi.fn();
const chunkFindMock = vi.fn();
const listSearchIndexesMock = vi.fn();
vi.mock("@/models/chunk.model", () => ({
  Chunk: {
    aggregate: (...a: unknown[]) => aggregateMock(...a),
    find: (...a: unknown[]) => chunkFindMock(...a),
    collection: { listSearchIndexes: (...a: unknown[]) => listSearchIndexesMock(...a) },
  },
}));

const ensureIndexOnceMock = vi.fn(async () => undefined);
vi.mock("./vector-index-runtime", () => ({ ensureVectorIndexOnce: () => ensureIndexOnceMock() }));

// Note.find(filter) -> chainable query whose .lean() resolves to noteRows(filter).
const noteFindMock = vi.fn();
const chain: Record<string, unknown> = {};
let noteRows: (filter: Record<string, unknown>) => unknown[] = () => [];
let lastFilter: Record<string, unknown> = {};
for (const m of ["select", "sort", "limit"]) chain[m] = vi.fn(() => chain);
chain.lean = vi.fn(async () => noteRows(lastFilter));
vi.mock("@/models/note.model", () => ({
  Note: {
    find: (filter: Record<string, unknown>) => {
      noteFindMock(filter);
      lastFilter = filter;
      return chain;
    },
  },
}));

import {
  retrieve,
  retrieveWithTexts,
  resolveOwnedNoteIds,
  listNoteTitles,
  makeSnippet,
  RetrievalUnavailableError,
  __resetIndexCacheForTests,
} from "./retrieve";

const USER = "user_abc";
const N1 = new Types.ObjectId().toHexString();
const N2 = new Types.ObjectId().toHexString();
const FOREIGN = new Types.ObjectId().toHexString();

function indexes(list: unknown[]) {
  listSearchIndexesMock.mockReturnValue({ toArray: async () => list });
}
const READY_INDEX = [{ name: "chunk_vector_index", queryable: true, status: "READY" }];

type Row = { userId?: string; noteId: string; text: string; score: number; ingestVersion?: number; label?: string; sourceName?: string };
let seq = 0;
function row(r: Row) {
  return {
    _id: new Types.ObjectId(),
    noteId: new Types.ObjectId(r.noteId),
    userId: r.userId ?? USER,
    ingestVersion: r.ingestVersion ?? 1,
    text: r.text ?? `chunk ${seq++}`,
    sourceName: r.sourceName ?? "Biology.pdf",
    loc: { kind: "page", start: 2, end: 2, label: r.label ?? "p. 2" },
    score: r.score,
  };
}

/** Ready notes owned by USER with the given live versions. */
function ownedNotes(versions: Record<string, number>, titles: Record<string, string> = {}) {
  noteRows = (filter) => {
    if (filter.userId !== USER) return [];
    const ids = ((filter._id as { $in: unknown[] }) ?? { $in: [] }).$in.map(String);
    return Object.entries(versions)
      .filter(([id]) => ids.includes(id))
      .map(([id, v]) => ({ _id: new Types.ObjectId(id), ingestVersion: v, title: titles[id] ?? "Note " + id.slice(-4) }));
  };
}

const pipeline = () => aggregateMock.mock.calls[0][0] as Record<string, Record<string, unknown>>[];

beforeEach(() => {
  vi.clearAllMocks();
  __resetIndexCacheForTests();
  delete process.env.VECTOR_INDEX;
  delete process.env.RAG_MIN_SCORE;
  embedQueryMock.mockResolvedValue([0.1, 0.2, 0.3]);
  indexes(READY_INDEX);
  aggregateMock.mockResolvedValue([]);
  ownedNotes({ [N1]: 1, [N2]: 1 });
});

afterEach(() => vi.restoreAllMocks());

describe("retrieve pipeline", () => {
  it("first stage is $vectorSearch with filter.userId, numCandidates 200, limit 24, path embedding, default index", async () => {
    await retrieve({ userId: USER, query: "what is mitosis" });
    const [first, second] = pipeline();
    expect(Object.keys(first)).toEqual(["$vectorSearch"]);
    expect(first.$vectorSearch).toMatchObject({
      index: "chunk_vector_index",
      path: "embedding",
      queryVector: [0.1, 0.2, 0.3],
      numCandidates: 200,
      limit: 24,
      filter: { userId: USER },
    });
    expect(second.$project).toMatchObject({ score: { $meta: "vectorSearchScore" } });
    expect(second.$project).not.toHaveProperty("embedding");
    expect(embedQueryMock).toHaveBeenCalledWith("what is mitosis");
  });

  it("uses the index name from VECTOR_INDEX", async () => {
    process.env.VECTOR_INDEX = "custom_idx";
    indexes([{ name: "custom_idx", queryable: true }]);
    await retrieve({ userId: USER, query: "q words" });
    expect(listSearchIndexesMock).toHaveBeenCalledWith("custom_idx");
    expect(pipeline()[0].$vectorSearch.index).toBe("custom_idx");
  });

  it("noteIds become filter.noteId.$in of ObjectIds (userId still present)", async () => {
    await retrieve({ userId: USER, query: "q words", noteIds: [N1, N2] });
    const filter = pipeline()[0].$vectorSearch.filter as { userId: string; noteId: { $in: unknown[] } };
    expect(filter.userId).toBe(USER);
    expect(filter.noteId.$in).toHaveLength(2);
    for (const id of filter.noteId.$in) expect(id).toBeInstanceOf(Types.ObjectId);
    expect(filter.noteId.$in.map(String)).toEqual([N1, N2]);
  });

  it("ignores noteIds the user does not own", async () => {
    await retrieve({ userId: USER, query: "q words", noteIds: [N1, FOREIGN, "not-an-id"] });
    const filter = pipeline()[0].$vectorSearch.filter as { userId: string; noteId: { $in: unknown[] } };
    expect(filter.noteId.$in.map(String)).toEqual([N1]);
    expect(filter.userId).toBe(USER);
  });

  it("all noteIds foreign -> [] without embedding or querying", async () => {
    expect(await retrieve({ userId: USER, query: "q words", noteIds: [FOREIGN] })).toEqual([]);
    expect(aggregateMock).not.toHaveBeenCalled();
    expect(embedQueryMock).not.toHaveBeenCalled();
  });

  it("filter.userId is present in every pipeline", async () => {
    await retrieve({ userId: USER, query: "one words" });
    await retrieve({ userId: USER, query: "two words", noteIds: [N2] });
    await retrieve({ userId: "user_other", query: "three words" });
    expect(aggregateMock).toHaveBeenCalledTimes(3);
    const users = aggregateMock.mock.calls.map((c) => c[0][0].$vectorSearch.filter.userId);
    expect(users).toEqual([USER, USER, "user_other"]);
  });

  it("empty / whitespace query -> [] and embedQuery is not called", async () => {
    expect(await retrieve({ userId: USER, query: "" })).toEqual([]);
    expect(await retrieve({ userId: USER, query: "   \n\t" })).toEqual([]);
    expect(embedQueryMock).not.toHaveBeenCalled();
    expect(aggregateMock).not.toHaveBeenCalled();
  });
});

describe("retrieve filtering", () => {
  it("drops hits below RAG_MIN_SCORE (default 0.81, tuned by scripts/rag-eval.ts; Atlas scale, no conversion)", async () => {
    aggregateMock.mockResolvedValue([
      row({ noteId: N1, text: "kept high", score: 0.9 }),
      row({ noteId: N1, text: "kept edge", score: 0.81 }),
      row({ noteId: N1, text: "dropped low", score: 0.809 }),
    ]);
    const out = await retrieveWithTexts({ userId: USER, query: "q words" });
    expect([...out.texts.values()].sort()).toEqual(["kept edge", "kept high"]);
    expect(out.citations.map((c) => c.score)).toEqual([0.9, 0.81]);
  });

  it("honours RAG_MIN_SCORE from env", async () => {
    process.env.RAG_MIN_SCORE = "0.95";
    aggregateMock.mockResolvedValue([row({ noteId: N1, text: "a", score: 0.9 })]);
    expect(await retrieve({ userId: USER, query: "q words" })).toEqual([]);
  });

  it("empty after threshold -> [] without loading notes", async () => {
    aggregateMock.mockResolvedValue([row({ noteId: N1, text: "low", score: 0.5 })]);
    expect(await retrieve({ userId: USER, query: "q words" })).toEqual([]);
    expect(noteFindMock).not.toHaveBeenCalled();
  });

  it("live-version post-filter drops hits from a stale or in-progress ingestVersion", async () => {
    ownedNotes({ [N1]: 3 });
    aggregateMock.mockResolvedValue([
      row({ noteId: N1, text: "old version", score: 0.95, ingestVersion: 2 }),
      row({ noteId: N1, text: "live version", score: 0.9, ingestVersion: 3 }),
      row({ noteId: N1, text: "in-progress version", score: 0.93, ingestVersion: 4 }),
    ]);
    const out = await retrieveWithTexts({ userId: USER, query: "q words" });
    expect([...out.texts.values()]).toEqual(["live version"]);
    const filter = noteFindMock.mock.calls.at(-1)![0];
    expect(filter).toMatchObject({ userId: USER, status: "ready" });
    expect(filter._id.$in.map(String)).toEqual([N1]);
  });

  it("drops a hit whose chunk userId differs from the caller (third tenant check)", async () => {
    aggregateMock.mockResolvedValue([
      row({ noteId: N1, text: "mine", score: 0.9 }),
      row({ noteId: N1, text: "someone else's", score: 0.95, userId: "user_other" }),
    ]);
    const out = await retrieveWithTexts({ userId: USER, query: "q words" });
    expect([...out.texts.values()]).toEqual(["mine"]);
    expect(pipeline()[1].$project).toMatchObject({ userId: 1 });
  });

  it("drops hits of a note that is not ready (or not found for this user)", async () => {
    ownedNotes({ [N1]: 1 }); // N2 is missing from the ready+owned result
    aggregateMock.mockResolvedValue([
      row({ noteId: N2, text: "processing note", score: 0.95 }),
      row({ noteId: N1, text: "ready note", score: 0.85 }),
    ]);
    const out = await retrieveWithTexts({ userId: USER, query: "q words" });
    expect([...out.texts.values()]).toEqual(["ready note"]);
  });

  it("never calls a Chunk.find fallback", async () => {
    aggregateMock.mockResolvedValue([]);
    await retrieve({ userId: USER, query: "q words" });
    aggregateMock.mockRejectedValue(new Error("boom"));
    await expect(retrieve({ userId: USER, query: "q words" })).rejects.toBeInstanceOf(RetrievalUnavailableError);
    expect(chunkFindMock).not.toHaveBeenCalled();
  });
});

describe("embedding rate limit", () => {
  const limited = (headers?: Record<string, string>, body?: string) =>
    new APICallError({ message: "quota", url: "u", requestBodyValues: {}, statusCode: 429, responseHeaders: headers, responseBody: body });

  it("an embedding 429 -> RetrievalUnavailableError with the parsed resetAt", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-12T15:00:00Z"));
    try {
      const body = JSON.stringify({
        error: { code: 429, message: "q", status: "RESOURCE_EXHAUSTED", details: [{ "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: "34s" }] },
      });
      embedQueryMock.mockRejectedValue(limited(undefined, body));
      const err = await retrieveWithTexts({ userId: USER, query: "q words" }).catch((e) => e);
      expect(err).toBeInstanceOf(RetrievalUnavailableError);
      expect(err.resetAt).toBe("2026-12-12T15:00:34.000Z");

      embedQueryMock.mockRejectedValue(limited()); // no reset info: assume a minute
      const err2 = await retrieveWithTexts({ userId: USER, query: "q words" }).catch((e) => e);
      expect(err2.resetAt).toBe("2026-12-12T15:01:00.000Z");
    } finally {
      vi.useRealTimers();
    }
  });

  it("other embedding failures carry no resetAt", async () => {
    embedQueryMock.mockRejectedValue(new Error("network down"));
    const err = await retrieveWithTexts({ userId: USER, query: "q words" }).catch((e) => e);
    expect(err).toBeInstanceOf(RetrievalUnavailableError);
    expect(err.resetAt).toBeUndefined();
  });
});

describe("retrieve citations", () => {
  it("numbers citations S1..Sn in final (reranked) order with loc label, source and texts", async () => {
    ownedNotes({ [N1]: 1, [N2]: 1 }, { [N2]: "Chem Title" });
    const r1 = row({ noteId: N1, text: "Cells divide using spindles and chromosomes.", score: 0.86, label: "p. 4" });
    const r2 = row({ noteId: N2, text: "Mitosis splits the nucleus into identical nuclei.", score: 0.85, label: "Slide 3", sourceName: "" });
    aggregateMock.mockResolvedValue([r1, r2]);
    const { citations, texts } = await retrieveWithTexts({ userId: USER, query: "mitosis nucleus" });
    expect(citations.map((c) => c.id)).toEqual(["S1", "S2"]);
    expect(citations[0]).toMatchObject({ noteId: N2, locLabel: "Slide 3", sourceName: "Chem Title", score: 0.85 });
    expect(citations[1]).toMatchObject({ noteId: N1, locLabel: "p. 4", sourceName: "Biology.pdf" });
    expect(texts.get("S1")).toBe(r2.text);
    expect(texts.get("S2")).toBe(r1.text);
  });

  it("carries the chunk id, and the page range for PDF (page) hits only", async () => {
    const pdf = { ...row({ noteId: N1, text: "Cells divide using spindles.", score: 0.9 }), loc: { kind: "page", start: 3, end: 4, label: "pp. 3–4" } };
    const slide = { ...row({ noteId: N2, text: "Mitosis splits the nucleus.", score: 0.85 }), loc: { kind: "slide", start: 2, end: 2, label: "Slide 2" } };
    aggregateMock.mockResolvedValue([pdf, slide]);
    const citations = await retrieve({ userId: USER, query: "q words" });
    const byNote = new Map(citations.map((c) => [c.noteId, c]));
    expect(byNote.get(N1)).toMatchObject({ chunkId: String(pdf._id), page: { start: 3, end: 4 } });
    expect(byNote.get(N2)).toMatchObject({ chunkId: String(slide._id) });
    expect(byNote.get(N2)).not.toHaveProperty("page");
  });

  it("returns at most k citations", async () => {
    aggregateMock.mockResolvedValue(
      Array.from({ length: 10 }, (_, i) => row({ noteId: N1, text: `alpha${i} beta${i} gamma${i} delta${i}`, score: 0.9 - i * 0.005 })),
    );
    expect(await retrieve({ userId: USER, query: "q words", k: 3 })).toHaveLength(3);
    expect(await retrieve({ userId: USER, query: "q words" })).toHaveLength(6);
  });

  it("snippet is <= 240 chars, cut at a word boundary with an ellipsis", async () => {
    const long = Array.from({ length: 80 }, (_, i) => `word${i}`).join(" ");
    aggregateMock.mockResolvedValue([row({ noteId: N1, text: long, score: 0.9 })]);
    const [c] = await retrieve({ userId: USER, query: "q words" });
    expect(c.snippet.length).toBeLessThanOrEqual(240);
    expect(c.snippet.endsWith("\u2026")).toBe(true);
    const body = c.snippet.slice(0, -1);
    expect(long.startsWith(body)).toBe(true);
    expect(long[body.length]).toBe(" ");
  });
});

describe("makeSnippet", () => {
  it("keeps short text whole (whitespace collapsed)", () => {
    expect(makeSnippet("  short\n\ntext  ")).toBe("short text");
  });
  it("cuts exactly at 240 when the boundary falls there", () => {
    const text = "a".repeat(239) + " tail";
    expect(makeSnippet(text)).toBe("a".repeat(239) + "\u2026");
  });
  it("hard-cuts a single giant word", () => {
    const s = makeSnippet("x".repeat(500));
    expect(s).toHaveLength(240);
    expect(s.endsWith("\u2026")).toBe(true);
  });
});

describe("index availability", () => {
  it("index absent -> RetrievalUnavailableError without running $vectorSearch or embedding", async () => {
    indexes([]);
    await expect(retrieve({ userId: USER, query: "q words" })).rejects.toBeInstanceOf(RetrievalUnavailableError);
    expect(aggregateMock).not.toHaveBeenCalled();
    expect(embedQueryMock).not.toHaveBeenCalled();
  });

  it("index not queryable -> RetrievalUnavailableError without running $vectorSearch", async () => {
    indexes([{ name: "chunk_vector_index", queryable: false, status: "BUILDING" }]);
    await expect(retrieve({ userId: USER, query: "q words" })).rejects.toBeInstanceOf(RetrievalUnavailableError);
    expect(aggregateMock).not.toHaveBeenCalled();
  });

  it("listSearchIndexes throwing -> RetrievalUnavailableError with cause", async () => {
    const boom = new Error("not atlas");
    listSearchIndexesMock.mockImplementation(() => {
      throw boom;
    });
    const err = await retrieve({ userId: USER, query: "q words" }).catch((e) => e);
    expect(err).toBeInstanceOf(RetrievalUnavailableError);
    expect(err.cause).toBe(boom);
    expect(aggregateMock).not.toHaveBeenCalled();
  });

  it("$vectorSearch throwing -> RetrievalUnavailableError keeping the original as cause", async () => {
    const boom = new Error("PlanExecutor error");
    aggregateMock.mockRejectedValue(boom);
    const err = await retrieve({ userId: USER, query: "q words" }).catch((e) => e);
    expect(err).toBeInstanceOf(RetrievalUnavailableError);
    expect(err.name).toBe("RetrievalUnavailableError");
    expect(err.cause).toBe(boom);
  });

  it("embedQuery throwing -> RetrievalUnavailableError and no $vectorSearch", async () => {
    embedQueryMock.mockRejectedValue(new Error("quota"));
    await expect(retrieve({ userId: USER, query: "q words" })).rejects.toBeInstanceOf(RetrievalUnavailableError);
    expect(aggregateMock).not.toHaveBeenCalled();
  });

  it("caches a queryable index for 5 minutes, then re-checks", async () => {
    let now = 1_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    await retrieve({ userId: USER, query: "q words" });
    await retrieve({ userId: USER, query: "q words" });
    expect(listSearchIndexesMock).toHaveBeenCalledTimes(1);
    now += 5 * 60_000 - 1;
    await retrieve({ userId: USER, query: "q words" });
    expect(listSearchIndexesMock).toHaveBeenCalledTimes(1);
    now += 2;
    await retrieve({ userId: USER, query: "q words" });
    expect(listSearchIndexesMock).toHaveBeenCalledTimes(2);
  });

  it("a missing index starts the self-healing creation without waiting for it", async () => {
    indexes([]);
    ensureIndexOnceMock.mockImplementationOnce(() => new Promise(() => {})); // never settles
    await expect(retrieve({ userId: USER, query: "q words" })).rejects.toBeInstanceOf(RetrievalUnavailableError);
    expect(ensureIndexOnceMock).toHaveBeenCalledTimes(1);
  });

  it("checks the index definition on the first (uncached) retrieval even when it is queryable", async () => {
    await retrieve({ userId: USER, query: "q words" });
    expect(ensureIndexOnceMock).toHaveBeenCalledTimes(1);
    await retrieve({ userId: USER, query: "q words" }); // cached: no further check
    expect(ensureIndexOnceMock).toHaveBeenCalledTimes(1);
  });

  it("does not cache a missing index (recovers as soon as it is queryable)", async () => {
    indexes([]);
    await expect(retrieve({ userId: USER, query: "q words" })).rejects.toBeInstanceOf(RetrievalUnavailableError);
    indexes(READY_INDEX);
    await expect(retrieve({ userId: USER, query: "q words" })).resolves.toEqual([]);
    expect(listSearchIndexesMock).toHaveBeenCalledTimes(2);
  });
});

describe("resolveOwnedNoteIds", () => {
  it("returns only valid ids owned by the user, in input order, deduped", async () => {
    expect(await resolveOwnedNoteIds(USER, [N2, FOREIGN, "bad", N1, N2])).toEqual([N2, N1]);
    const filter = noteFindMock.mock.calls[0][0];
    expect(filter.userId).toBe(USER);
    expect(filter._id.$in.map(String)).toEqual([N2, FOREIGN, N1]);
  });

  it("returns [] without querying when nothing is a valid ObjectId", async () => {
    expect(await resolveOwnedNoteIds(USER, ["bad", "123456789012"])).toEqual([]);
    expect(noteFindMock).not.toHaveBeenCalled();
  });
});

describe("listNoteTitles", () => {
  it("returns ready note titles for the user, newest first, limited", async () => {
    noteRows = () => [{ title: "B" }, { title: "A" }];
    expect(await listNoteTitles(USER)).toEqual(["B", "A"]);
    expect(noteFindMock).toHaveBeenCalledWith({ userId: USER, status: "ready" });
    expect(chain.sort).toHaveBeenCalledWith({ createdAt: -1 });
    expect(chain.limit).toHaveBeenCalledWith(50);
    expect(chain.select).toHaveBeenCalledWith("title");
    await listNoteTitles(USER, 5);
    expect(chain.limit).toHaveBeenLastCalledWith(5);
  });
});

describe("userId guard (tenant boundary)", () => {
  const BAD: unknown[] = [undefined, null, "", "   ", 42];
  const calls: [string, (u: unknown) => Promise<unknown>][] = [
    ["retrieve", (u) => retrieve({ userId: u as string, query: "q words", noteIds: [N1] })],
    ["retrieveWithTexts", (u) => retrieveWithTexts({ userId: u as string, query: "q words", noteIds: [N1] })],
    ["resolveOwnedNoteIds", (u) => resolveOwnedNoteIds(u as string, [N1])],
    ["listNoteTitles", (u) => listNoteTitles(u as string)],
  ];

  for (const [name, call] of calls) {
    it.each(BAD.map((b) => [b]))(`${name} throws for userId %j without touching the DB or embeddings`, async (bad) => {
      aggregateMock.mockResolvedValue([row({ noteId: N1, text: "secret", score: 0.99 })]);
      const err = (await call(bad).catch((e) => e)) as Error;
      expect(err).toBeInstanceOf(Error);
      expect(err).not.toBeInstanceOf(RetrievalUnavailableError);
      expect(err.message).toBe("retrieve: userId is required");
      expect(aggregateMock).not.toHaveBeenCalled();
      expect(noteFindMock).not.toHaveBeenCalled();
      expect(chunkFindMock).not.toHaveBeenCalled();
      expect(embedQueryMock).not.toHaveBeenCalled();
      expect(listSearchIndexesMock).not.toHaveBeenCalled();
    });
  }
});
