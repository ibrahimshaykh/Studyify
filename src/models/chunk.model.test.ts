import { describe, it, expect } from "vitest";
import { Types } from "mongoose";
import { Chunk } from "./chunk.model";

type IdxEntry = [Record<string, unknown>, { unique?: boolean }?];

const base = () => ({
  userId: "u",
  noteId: new Types.ObjectId(),
  ingestVersion: 1,
  chunkIndex: 0,
  text: "hi",
  embedding: [0.1],
  embeddingModel: "m",
  sourceName: "n",
});

describe("Chunk model", () => {
  it("requires loc.label", () => {
    const err = new Chunk({ ...base(), loc: { kind: "page" } }).validateSync();
    expect(err?.errors["loc.label"]).toBeDefined();
  });
  it("accepts a valid loc", () => {
    expect(new Chunk({ ...base(), loc: { kind: "page", start: 1, end: 1, label: "p. 1" } }).validateSync()).toBeUndefined();
  });
  it("has unique noteId+ingestVersion+chunkIndex index", () => {
    const idx = Chunk.schema.indexes();
    expect(
      idx.some(([f, o]: IdxEntry) => JSON.stringify(f) === JSON.stringify({ noteId: 1, ingestVersion: 1, chunkIndex: 1 }) && o?.unique)
    ).toBe(true);
    expect(idx.some(([f]: IdxEntry) => "userId" in f)).toBe(true);
  });
});
