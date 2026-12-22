import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Collection } from "mongodb";
import { VECTOR_INDEX_DEFINITION } from "./vector-index";

vi.mock("@/lib/db", () => ({ connectDB: vi.fn(async () => undefined) }));
vi.mock("@/models/chunk.model", () => ({ Chunk: {} }));
vi.mock("@/lib/ai/embeddings", () => ({ EMBEDDING_DIMS: 768 }));

import { ensureVectorIndexOnce, __resetVectorIndexOnceForTests, type IndexTarget } from "./vector-index-runtime";

const NAME = "chunk_vector_index";
type Listed = { name: string; queryable?: boolean; latestDefinition?: unknown };
const index = (dims: number, queryable = true): Listed => ({
  name: NAME,
  queryable,
  latestDefinition: VECTOR_INDEX_DEFINITION(dims),
});

/** A fake collection whose search-index list changes as indexes are created and dropped. */
function fakeTarget(initial: Listed[]) {
  let listed = [...initial];
  const collection = {
    listSearchIndexes: vi.fn(() => ({ toArray: async () => [...listed] })),
    createSearchIndex: vi.fn(async (spec: { name: string; definition: unknown }) => {
      listed = [...listed, { name: spec.name, queryable: true, latestDefinition: spec.definition }];
      return spec.name;
    }),
    dropSearchIndex: vi.fn(async (name: string) => {
      listed = listed.filter((i) => i.name !== name);
    }),
  };
  const createCollection = vi.fn(async () => undefined);
  const target: IndexTarget = {
    collection: collection as unknown as Collection,
    db: { createCollection },
    collectionName: "chunks",
  };
  return { collection, createCollection, getTarget: vi.fn(async () => target) };
}

let info: ReturnType<typeof vi.spyOn>;
let error: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  __resetVectorIndexOnceForTests();
  delete process.env.VECTOR_INDEX;
  delete process.env.RAG_INDEX_AUTOFIX;
  info = vi.spyOn(console, "info").mockImplementation(() => {});
  error = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("ensureVectorIndexOnce", () => {
  it("creates a missing index once, even under concurrent calls", async () => {
    const f = fakeTarget([]);
    await Promise.all([
      ensureVectorIndexOnce(f.getTarget),
      ensureVectorIndexOnce(f.getTarget),
      ensureVectorIndexOnce(f.getTarget),
    ]);
    await ensureVectorIndexOnce(f.getTarget);
    expect(f.getTarget).toHaveBeenCalledTimes(1);
    expect(f.createCollection).toHaveBeenCalledWith("chunks");
    expect(f.collection.createSearchIndex).toHaveBeenCalledTimes(1);
    expect(f.collection.createSearchIndex).toHaveBeenCalledWith({
      name: NAME,
      type: "vectorSearch",
      definition: VECTOR_INDEX_DEFINITION(768),
    });
    expect(info).toHaveBeenCalledWith("[rag] creating vector index");
    expect(info).toHaveBeenCalledWith("[rag] vector index ready");
    expect(info).toHaveBeenCalledTimes(2);
  });

  it("does nothing when a matching index exists (queryable or still building)", async () => {
    for (const queryable of [true, false]) {
      __resetVectorIndexOnceForTests();
      const f = fakeTarget([index(768, queryable)]);
      await ensureVectorIndexOnce(f.getTarget);
      expect(f.collection.createSearchIndex).not.toHaveBeenCalled();
      expect(f.collection.dropSearchIndex).not.toHaveBeenCalled();
      expect(f.createCollection).not.toHaveBeenCalled();
    }
    expect(info).not.toHaveBeenCalled();
  });

  it("recreates an index with the wrong dimensions", async () => {
    vi.useFakeTimers();
    try {
      const f = fakeTarget([index(384)]);
      const p = ensureVectorIndexOnce(f.getTarget);
      await vi.runAllTimersAsync();
      await p;
      expect(f.collection.dropSearchIndex).toHaveBeenCalledWith(NAME);
      expect(f.collection.createSearchIndex).toHaveBeenCalledTimes(1);
      expect(f.collection.createSearchIndex.mock.calls[0][0].definition).toEqual(VECTOR_INDEX_DEFINITION(768));
    } finally {
      vi.useRealTimers();
    }
  });

  it("RAG_INDEX_AUTOFIX=0: a mismatched index is only reported, never dropped", async () => {
    process.env.RAG_INDEX_AUTOFIX = "0";
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const f = fakeTarget([index(384)]);
    await ensureVectorIndexOnce(f.getTarget);
    expect(f.collection.dropSearchIndex).not.toHaveBeenCalled();
    expect(f.collection.createSearchIndex).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain("RAG_INDEX_AUTOFIX=0");
  });

  it("RAG_INDEX_AUTOFIX=0 still creates a missing index", async () => {
    process.env.RAG_INDEX_AUTOFIX = "0";
    const f = fakeTarget([]);
    await ensureVectorIndexOnce(f.getTarget);
    expect(f.collection.createSearchIndex).toHaveBeenCalledTimes(1);
  });

  it("uses VECTOR_INDEX for the index name", async () => {
    process.env.VECTOR_INDEX = "custom_index";
    const f = fakeTarget([]);
    await ensureVectorIndexOnce(f.getTarget);
    expect(f.collection.createSearchIndex.mock.calls[0][0].name).toBe("custom_index");
  });

  it("logs errors instead of throwing, and retries only after a cooldown", async () => {
    vi.useFakeTimers();
    try {
      const f = fakeTarget([]);
      f.collection.listSearchIndexes.mockImplementationOnce(() => ({
        toArray: async () => Promise.reject(new Error("Atlas unreachable")),
      }));
      await expect(ensureVectorIndexOnce(f.getTarget)).resolves.toBeUndefined();
      expect(error).toHaveBeenCalledTimes(1);
      expect(String(error.mock.calls[0][0])).toContain("[rag] vector index setup failed");

      // Inside the cooldown: no new attempt.
      await ensureVectorIndexOnce(f.getTarget);
      expect(f.getTarget).toHaveBeenCalledTimes(1);

      // After it: tries again and creates the index.
      vi.advanceTimersByTime(61_000);
      await ensureVectorIndexOnce(f.getTarget);
      expect(f.getTarget).toHaveBeenCalledTimes(2);
      expect(f.collection.createSearchIndex).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("swallows a failing target lookup (e.g. no MONGODB_URI)", async () => {
    const getTarget = vi.fn(async (): Promise<IndexTarget> => Promise.reject(new Error("MONGODB_URI is not set")));
    await expect(ensureVectorIndexOnce(getTarget)).resolves.toBeUndefined();
    expect(error).toHaveBeenCalledTimes(1);
  });
});
