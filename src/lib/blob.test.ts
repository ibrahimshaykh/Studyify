// src/lib/blob.test.ts
import { describe, it, expect, vi } from "vitest";

const delMock = vi.fn().mockResolvedValue(undefined);
vi.mock("@vercel/blob", () => ({ del: delMock }));

describe("deleteNoteFile", () => {
  it("delegates to del() with the given URL", async () => {
    const { deleteNoteFile } = await import("./blob");
    await deleteNoteFile("https://blob.vercel-storage.com/notes/abc-lecture.pdf");
    expect(delMock).toHaveBeenCalledWith("https://blob.vercel-storage.com/notes/abc-lecture.pdf");
  });

  it("no longer exposes uploadNoteFile", async () => {
    const mod = await import("./blob");
    expect("uploadNoteFile" in mod).toBe(false);
  });
});
