import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Collection } from "mongodb";
import { VECTOR_INDEX_DEFINITION, ensureCollection, ensureVectorIndex, indexMatches } from "./vector-index.ts";

type Listed = {
  name: string;
  type?: string;
  queryable?: boolean;
  status?: string;
  latestDefinition?: unknown;
};

function fake(listings: Listed[][]) {
  let call = 0;
  const col = {
    listSearchIndexes: vi.fn(() => ({
      toArray: async () => listings[Math.min(call++, listings.length - 1)],
    })),
    createSearchIndex: vi.fn(async () => "chunk_vector_index"),
    dropSearchIndex: vi.fn(async () => undefined),
  };
  return col;
}
const asCol = (c: unknown) => c as Collection;
const NAME = "chunk_vector_index";
const existing = (dims: number, queryable = true): Listed => ({
  name: NAME,
  type: "vectorSearch",
  queryable,
  status: queryable ? "READY" : "PENDING",
  latestDefinition: VECTOR_INDEX_DEFINITION(dims),
});

describe("VECTOR_INDEX_DEFINITION", () => {
  it("matches the spec", () => {
    expect(VECTOR_INDEX_DEFINITION(768)).toEqual({
      fields: [
        { type: "vector", path: "embedding", numDimensions: 768, similarity: "cosine" },
        { type: "filter", path: "userId" },
        { type: "filter", path: "noteId" },
      ],
    });
  });
});

describe("ensureVectorIndex", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("creates when absent", async () => {
    const c = fake([[], [existing(768)]]);
    const r = await ensureVectorIndex(asCol(c), { name: NAME, dims: 768 });
    expect(c.createSearchIndex).toHaveBeenCalledWith({
      name: NAME,
      type: "vectorSearch",
      definition: VECTOR_INDEX_DEFINITION(768),
    });
    expect(r).toEqual({ action: "created", queryable: true });
  });

  it("no-op when identical and queryable", async () => {
    const c = fake([[existing(768)]]);
    const r = await ensureVectorIndex(asCol(c), { name: NAME, dims: 768 });
    expect(c.createSearchIndex).not.toHaveBeenCalled();
    expect(c.dropSearchIndex).not.toHaveBeenCalled();
    expect(r).toEqual({ action: "exists", queryable: true });
  });

  it("recreates when numDimensions differs", async () => {
    const c = fake([[existing(384)], [], [existing(768)]]);
    const p = ensureVectorIndex(asCol(c), { name: NAME, dims: 768 });
    await vi.runAllTimersAsync();
    const r = await p;
    expect(c.dropSearchIndex).toHaveBeenCalledWith(NAME);
    expect(c.createSearchIndex).toHaveBeenCalledTimes(1);
    expect(r).toEqual({ action: "recreated", queryable: true });
  });

  it("treats a concurrent creation (code 68, already exists) as success and waits for it", async () => {
    const c = fake([[], [existing(768, false)], [existing(768, true)]]);
    c.createSearchIndex.mockRejectedValueOnce(
      Object.assign(new Error('Index already exists with name "chunk_vector_index"'), { code: 68, codeName: "IndexAlreadyExists" }),
    );
    const p = ensureVectorIndex(asCol(c), { name: NAME, dims: 768 });
    await vi.runAllTimersAsync();
    expect(await p).toEqual({ action: "created", queryable: true });
  });

  it("still rethrows other creation errors", async () => {
    const c = fake([[]]);
    c.createSearchIndex.mockRejectedValueOnce(Object.assign(new Error("not authorized"), { code: 13 }));
    await expect(ensureVectorIndex(asCol(c), { name: NAME, dims: 768 })).rejects.toThrow("not authorized");
  });

  it("checkOnly reports missing without creating", async () => {
    const c = fake([[]]);
    const r = await ensureVectorIndex(asCol(c), { name: NAME, dims: 768, checkOnly: true });
    expect(c.createSearchIndex).not.toHaveBeenCalled();
    expect(r).toEqual({ action: "missing", queryable: false });
  });

  it("polls until queryable then resolves", async () => {
    const c = fake([[existing(768, false)], [existing(768, false)], [existing(768, true)]]);
    const p = ensureVectorIndex(asCol(c), { name: NAME, dims: 768 });
    await vi.runAllTimersAsync();
    expect(await p).toEqual({ action: "exists", queryable: true });
    expect(c.listSearchIndexes.mock.calls.length).toBe(3);
  });

  it("times out with a clear error", async () => {
    const c = fake([[existing(768, false)]]);
    const p = ensureVectorIndex(asCol(c), { name: NAME, dims: 768, timeoutMs: 5000 });
    const assertion = expect(p).rejects.toThrow(/not queryable after 5000ms/);
    await vi.advanceTimersByTimeAsync(10_000);
    await assertion;
  });
});

describe("indexMatches", () => {
  it("is true for the wanted definition in any field order", () => {
    const def = VECTOR_INDEX_DEFINITION(768);
    const listed = { name: NAME, latestDefinition: { fields: [...(def.fields as unknown[])].reverse() } };
    expect(indexMatches(listed, 768)).toBe(true);
  });

  it("is false for other dimensions or a missing definition", () => {
    expect(indexMatches(existing(384), 768)).toBe(false);
    expect(indexMatches({ name: NAME }, 768)).toBe(false);
  });
});

describe("ensureCollection", () => {
  it("creates the collection", async () => {
    const db = { createCollection: vi.fn(async () => ({})) };
    await ensureCollection(db, "chunks");
    expect(db.createCollection).toHaveBeenCalledWith("chunks");
  });

  it("ignores NamespaceExists (code 48)", async () => {
    const err = Object.assign(new Error("Collection already exists"), { code: 48, codeName: "NamespaceExists" });
    const db = { createCollection: vi.fn(async () => Promise.reject(err)) };
    await expect(ensureCollection(db, "chunks")).resolves.toBeUndefined();
  });

  it("rethrows other errors", async () => {
    const err = Object.assign(new Error("not authorized"), { code: 13 });
    const db = { createCollection: vi.fn(async () => Promise.reject(err)) };
    await expect(ensureCollection(db, "chunks")).rejects.toThrow("not authorized");
  });
});
