import { describe, it, expect, vi, beforeEach } from "vitest";

const updateOne = vi.fn();
const findOne = vi.fn();
const deleteMany = vi.fn();
vi.mock("@/models/ingest-artifact.model", () => ({
  IngestArtifact: {
    updateOne: (...a: unknown[]) => updateOne(...a),
    findOne: (...a: unknown[]) => findOne(...a),
    deleteMany: (...a: unknown[]) => deleteMany(...a),
  },
}));

import { putArtifact, getArtifact, deleteArtifacts } from "./ingest-store";

const leanOf = (v: unknown) => ({ lean: () => Promise.resolve(v) });

describe("ingest-store", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    updateOne.mockResolvedValue({ acknowledged: true });
    deleteMany.mockResolvedValue({ deletedCount: 2 });
  });

  it("putArtifact upserts keyed by noteId+version+kind and refreshes createdAt", async () => {
    await putArtifact("n1", 3, "segments", [{ text: "a" }]);
    expect(updateOne).toHaveBeenCalledTimes(1);
    const [filter, update, opts] = updateOne.mock.calls[0];
    expect(filter).toEqual({ noteId: "n1", version: 3, kind: "segments" });
    expect(update.$set.data).toEqual([{ text: "a" }]);
    expect(update.$set.createdAt).toBeInstanceOf(Date);
    expect(opts).toEqual({ upsert: true });
  });

  it("getArtifact returns the stored data", async () => {
    findOne.mockReturnValue(leanOf({ data: [1, 2, 3] }));
    await expect(getArtifact<number[]>("n1", 3, "chunks")).resolves.toEqual([1, 2, 3]);
    expect(findOne.mock.calls[0][0]).toEqual({ noteId: "n1", version: 3, kind: "chunks" });
  });

  it("getArtifact can project a slice of the data array", async () => {
    findOne.mockReturnValue(leanOf({ data: [2] }));
    await getArtifact("n1", 3, "chunks", { slice: [100, 100] });
    expect(findOne.mock.calls[0][1]).toEqual({ data: { $slice: [100, 100] } });
  });

  it("getArtifact throws when the artifact is missing", async () => {
    findOne.mockReturnValue(leanOf(null));
    await expect(getArtifact("n1", 3, "chunks")).rejects.toThrow(/missing/);
  });

  it("deleteArtifacts removes every artifact of the note", async () => {
    await deleteArtifacts("n1");
    expect(deleteMany).toHaveBeenCalledWith({ noteId: "n1" });
  });

  it("deleteArtifacts can be scoped to one version", async () => {
    await deleteArtifacts("n1", 3);
    expect(deleteMany).toHaveBeenCalledWith({ noteId: "n1", version: 3 });
  });
});
