import { describe, it, expect } from "vitest";
import { Types } from "mongoose";
import { IngestArtifact } from "./ingest-artifact.model";

type IdxEntry = [Record<string, unknown>, { unique?: boolean; expireAfterSeconds?: number }?];

describe("IngestArtifact model", () => {
  it("uses the ingest_artifacts collection", () => {
    expect(IngestArtifact.collection.collectionName).toBe("ingest_artifacts");
  });

  it("expires documents 24 h after createdAt", () => {
    const idx = IngestArtifact.schema.indexes() as IdxEntry[];
    expect(
      idx.some(([f, o]) => JSON.stringify(f) === JSON.stringify({ createdAt: 1 }) && o?.expireAfterSeconds === 86_400)
    ).toBe(true);
  });

  it("is unique per noteId+version+kind", () => {
    const idx = IngestArtifact.schema.indexes() as IdxEntry[];
    expect(
      idx.some(([f, o]) => JSON.stringify(f) === JSON.stringify({ noteId: 1, version: 1, kind: 1 }) && o?.unique)
    ).toBe(true);
  });

  it("rejects an unknown kind and accepts a valid artifact", () => {
    const base = { noteId: new Types.ObjectId(), version: 1, data: [] };
    expect(new IngestArtifact({ ...base, kind: "blob" }).validateSync()?.errors.kind).toBeDefined();
    const ok = new IngestArtifact({ ...base, kind: "segments" });
    expect(ok.validateSync()).toBeUndefined();
    expect(ok.createdAt).toBeInstanceOf(Date);
  });
});
