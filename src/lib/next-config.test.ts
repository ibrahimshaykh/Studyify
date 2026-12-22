import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import nextConfig from "../../next.config";

const ROOT = path.resolve(__dirname, "../..");
const includes = nextConfig.outputFileTracingIncludes?.["/api/inngest"] ?? [];

/** The fixed part of a trace pattern: the whole path when it has no glob, else the directory before the first glob. */
const base = (pattern: string) => {
  const head = pattern.split(/[*?[{]/)[0];
  return head === pattern ? pattern : head.slice(0, head.lastIndexOf("/"));
};

/** Whether a trace pattern (`**` = any path, `*` = any name characters) matches a file path. */
const matches = (pattern: string, file: string) => {
  const re = pattern
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*\*\/\*/g, "\u0000")
    .replace(/\*/g, "[^/]*")
    .replace(/\u0000/g, ".*");
  return new RegExp(`^${re}$`).test(file);
};

// Production, 2026-12-20: tesseract.js's worker thread starts from a computed path, the tracer left out
// the worker script's own requires, and every image note hung on "Reading…" ("Cannot find module '..'").
describe("files force-included in the Inngest function bundle", () => {
  it("cover tesseract.js's worker script, its WASM core and the worker's dependencies", () => {
    const covered = (file: string) => includes.some((p) => matches(p, file));
    for (const file of [
      "./node_modules/tesseract.js/src/worker-script/index.js",
      "./node_modules/tesseract.js/src/worker-script/node/index.js",
      "./node_modules/tesseract.js-core/tesseract-core-simd-lstm.wasm",
      "./node_modules/tesseract.js-core/tesseract-core-relaxedsimd-lstm.wasm",
      "./node_modules/tesseract.js-core/tesseract-core-lstm.wasm",
      // Loaded in production after the first fix included only the LSTM builds.
      "./node_modules/tesseract.js-core/tesseract-core-relaxedsimd.js",
      "./node_modules/tesseract.js-core/tesseract-core-relaxedsimd.wasm",
      "./node_modules/tesseract.js-core/tesseract-core-simd.wasm",
      "./node_modules/tesseract.js-core/tesseract-core.wasm",
    ]) {
      expect(covered(file), file).toBe(true);
    }
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "node_modules/tesseract.js/package.json"), "utf8")) as {
      dependencies: Record<string, string>;
    };
    for (const dep of Object.keys(pkg.dependencies).filter((d) => d !== "opencollective-postinstall")) {
      expect(covered(`./node_modules/${dep}/package.json`), dep).toBe(true);
    }
  });

  it("only name paths that exist", () => {
    for (const p of includes) expect(fs.existsSync(path.join(ROOT, base(p))), p).toBe(true);
  });
});

// Production, 2026-12-20: Stop never aborted the model call on Vercel (request cancellation is opt-in).
describe("vercel.json", () => {
  it("turns on request cancellation for the chat route, by a path that exists", () => {
    const config = JSON.parse(fs.readFileSync(path.join(ROOT, "vercel.json"), "utf8")) as {
      functions?: Record<string, { supportsCancellation?: boolean }>;
    };
    const chat = "src/app/api/chat/route.ts";
    expect(config.functions?.[chat]?.supportsCancellation).toBe(true);
    expect(fs.existsSync(path.join(ROOT, chat))).toBe(true);
  });
});
