// NOTE: adm-zip's constructor branches on `input instanceof Uint8Array` to
// decide whether it was handed a Buffer or an options object (adm-zip.js).
// Under the project's default jsdom test environment, Buffers created in the
// test file and the Uint8Array referenced inside the adm-zip CJS module are
// not `instanceof`-compatible (a realm mismatch introduced by jsdom), so the
// constructor silently mis-detects the input as an options object and builds
// an empty archive instead of throwing. Running this file under the plain
// "node" environment avoids the mismatch and lets adm-zip see a real Buffer.
// @vitest-environment node
import { describe, it, expect } from "vitest";
import AdmZip from "adm-zip";
import { extractPptxText, extractDocxText } from "./office";

describe("extractPptxText", () => {
  it("extracts and joins text from slide XML in slide order", () => {
    const zip = new AdmZip();
    zip.addFile(
      "ppt/slides/slide2.xml",
      Buffer.from('<a:p><a:r><a:t>Second slide</a:t></a:r></a:p>')
    );
    zip.addFile(
      "ppt/slides/slide1.xml",
      Buffer.from('<a:p><a:r><a:t>First slide</a:t></a:r></a:p>')
    );
    const buffer = zip.toBuffer();

    const result = extractPptxText(buffer);
    expect(result).toBe("First slide\n\nSecond slide");
  });

  it("rejects a slide entry whose declared size exceeds the zip-bomb cap", () => {
    const zip = new AdmZip();
    // AdmZip's addFile lets us set arbitrary uncompressed content; to simulate
    // an oversized entry without actually allocating 20MB+ in this test, we
    // patch the entry's header.size after adding a small real entry.
    zip.addFile("ppt/slides/slide1.xml", Buffer.from("<a:p><a:t>tiny</a:t></a:p>"));
    const entries = zip.getEntries();
    entries[0].header.size = 25 * 1024 * 1024; // claim 25MB, over the 20MB cap
    const buffer = zip.toBuffer();

    expect(() => extractPptxText(buffer)).toThrow(/too large/i);
  });
});

describe("extractDocxText", () => {
  it("extracts text from word/document.xml", () => {
    const zip = new AdmZip();
    zip.addFile(
      "word/document.xml",
      Buffer.from('<w:p><w:r><w:t>Hello from docx</w:t></w:r></w:p>')
    );
    const buffer = zip.toBuffer();

    const result = extractDocxText(buffer);
    expect(result).toBe("Hello from docx");
  });

  it("returns an empty string when document.xml is missing", () => {
    const zip = new AdmZip();
    zip.addFile("word/other.xml", Buffer.from("<x/>"));
    const buffer = zip.toBuffer();

    expect(extractDocxText(buffer)).toBe("");
  });
});
