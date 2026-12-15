import { afterEach, describe, expect, it } from "vitest";
import { APICallError } from "ai";
import { MockEmbeddingModelV4 } from "ai/test";
import {
  EMBEDDING_DIMS,
  EmbeddingDimensionError,
  __setEmbeddingModelForTests,
  embedDocuments,
  embedQuery,
} from "./embeddings";

const vec = (n = EMBEDDING_DIMS) => Array.from({ length: n }, () => 0.1);

function mockModel(opts: { dims?: number; maxEmbeddingsPerCall?: number; delayMs?: number } = {}) {
  let inFlight = 0;
  let peak = 0;
  const model = new MockEmbeddingModelV4({
    maxEmbeddingsPerCall: opts.maxEmbeddingsPerCall ?? 100,
    supportsParallelCalls: true,
    doEmbed: async ({ values }) => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      if (opts.delayMs) await new Promise((r) => setTimeout(r, opts.delayMs));
      inFlight--;
      return { embeddings: values.map(() => vec(opts.dims)), warnings: [] };
    },
  });
  return { model, peak: () => peak };
}

afterEach(() => __setEmbeddingModelForTests(null));

describe("embeddings", () => {
  it("embedDocuments([]) returns [] without calling the model", async () => {
    const { model } = mockModel();
    __setEmbeddingModelForTests(model);
    await expect(embedDocuments([])).resolves.toEqual([]);
    expect(model.doEmbedCalls).toHaveLength(0);
  });

  it('prefixes documents with "title: none | text: " and queries with "task: search result | query: "', async () => {
    const { model } = mockModel();
    __setEmbeddingModelForTests(model);
    await embedDocuments(["alpha", "beta"]);
    await embedQuery("what is alpha?");
    expect(model.doEmbedCalls[0].values).toEqual(["title: none | text: alpha", "title: none | text: beta"]);
    expect(model.doEmbedCalls[1].values).toEqual(["task: search result | query: what is alpha?"]);
  });

  it("passes outputDimensionality 768 in providerOptions.google", async () => {
    const { model } = mockModel();
    __setEmbeddingModelForTests(model);
    await embedDocuments(["a"]);
    await embedQuery("a");
    for (const call of model.doEmbedCalls) {
      expect(call.providerOptions?.google).toEqual({ outputDimensionality: 768 });
    }
  });

  it("throws EmbeddingDimensionError when a vector has the wrong length", async () => {
    __setEmbeddingModelForTests(mockModel({ dims: 10 }).model);
    await expect(embedDocuments(["a"])).rejects.toBeInstanceOf(EmbeddingDimensionError);
    await expect(embedQuery("a")).rejects.toBeInstanceOf(EmbeddingDimensionError);
  });

  it("rejects more than 50 texts per call (one batch stays well under the 30K tokens/min free tier)", async () => {
    __setEmbeddingModelForTests(mockModel().model);
    await expect(embedDocuments(Array.from({ length: 51 }, (_, i) => `t${i}`))).rejects.toThrow(/50/);
    await expect(embedDocuments(Array.from({ length: 50 }, (_, i) => `t${i}`))).resolves.toHaveLength(50);
  });

  it("embedDocuments does not retry a 429 itself (Inngest retries the step at the reset)", async () => {
    const model = new MockEmbeddingModelV4({
      maxEmbeddingsPerCall: 100,
      doEmbed: async () => {
        throw new APICallError({ message: "quota", url: "u", requestBodyValues: {}, statusCode: 429, isRetryable: true });
      },
    });
    __setEmbeddingModelForTests(model);
    await expect(embedDocuments(["a"])).rejects.toMatchObject({ statusCode: 429 });
    expect(model.doEmbedCalls).toHaveLength(1);
  });

  it("uses maxParallelCalls 2", async () => {
    const m = mockModel({ maxEmbeddingsPerCall: 1, delayMs: 20 });
    __setEmbeddingModelForTests(m.model);
    await embedDocuments(Array.from({ length: 8 }, (_, i) => `t${i}`));
    expect(m.model.doEmbedCalls).toHaveLength(8);
    expect(m.peak()).toBe(2);
  });
});
