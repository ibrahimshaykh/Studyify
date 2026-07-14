// src/lib/blob.test.ts
import { describe, it, expect, vi } from "vitest";

const putMock = vi.fn().mockResolvedValue({ url: "https://blob.vercel-storage.com/notes/abc-lecture.pdf" });
const delMock = vi.fn().mockResolvedValue(undefined);
vi.mock("@vercel/blob", () => ({ put: putMock, del: delMock }));

describe("uploadNoteFile", () => {
  it("uploads under a namespaced, randomized path and returns the blob URL", async () => {
    const { uploadNoteFile } = await import("./blob");
    const result = await uploadNoteFile(
      "user_123",
      "lecture.pdf",
      Buffer.from("fake pdf bytes"),
      "application/pdf"
    );
    expect(result).toEqual({ url: "https://blob.vercel-storage.com/notes/abc-lecture.pdf" });

    const [pathname, body, options] = putMock.mock.calls[0];
    expect(pathname).toMatch(/^notes\/user_123\/.+-lecture\.pdf$/);
    expect(body).toBeInstanceOf(Buffer);
    expect(options).toMatchObject({ access: "public", contentType: "application/pdf" });
  });
});

describe("deleteNoteFile", () => {
  it("delegates to del() with the given URL", async () => {
    const { deleteNoteFile } = await import("./blob");
    await deleteNoteFile("https://blob.vercel-storage.com/notes/abc-lecture.pdf");
    expect(delMock).toHaveBeenCalledWith("https://blob.vercel-storage.com/notes/abc-lecture.pdf");
  });
});
