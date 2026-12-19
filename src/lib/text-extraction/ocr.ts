import { tmpdir } from "node:os";
import { createWorker, type Worker } from "tesseract.js";
import { MAX_OCR_PAGES } from "@/lib/constants";
import type { Segment } from "@/lib/rag/types";
import { normalizeText } from "./normalize";

const RASTER_SCALE = 2; // higher = sharper page image = better OCR (but slower)

/**
 * Worker start-up (worker thread + WASM core + eng.traineddata download) normally takes seconds. A worker
 * thread that dies while loading (on Vercel its files were once missing from the bundle) never settles
 * the promise, which hung every image note until the 300 s function timeout, four times over with retries.
 */
export const WORKER_START_TIMEOUT_MS = 90_000;

let workerPromise: Promise<Worker> | null = null;

/** Test seam: forget the shared worker. */
export function __resetOcrWorkerForTests(): void {
  workerPromise = null;
}

// One shared Tesseract worker, created on first use, reused across calls within the same serverless
// instance's lifetime. A failed or timed-out start is not cached: the next call starts a fresh worker.
async function getWorker(): Promise<Worker> {
  if (!workerPromise) {
    const starting = createWorker("eng", undefined, {
      // The default cache path (the cwd) is read-only on Vercel; the OS temp dir is writable.
      cachePath: tmpdir(),
      // Without a handler tesseract.js rethrows a failed job inside its worker message listener: an
      // uncaught exception that took down the whole function process in production. The job's own
      // promise still rejects, so the caller sees the error either way.
      errorHandler: (err: unknown) => console.error("[ocr] tesseract job failed:", err),
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("OCR engine failed to start in time")), WORKER_START_TIMEOUT_MS);
    });
    const attempt: Promise<Worker> = Promise.race([starting, timeout])
      .catch((err: unknown) => {
        if (workerPromise === attempt) workerPromise = null;
        // A start that finishes after the timeout is shut down rather than leaked.
        starting.then((w) => w.terminate()).catch(() => {});
        throw err;
      })
      .finally(() => clearTimeout(timer));
    workerPromise = attempt;
  }
  return workerPromise;
}

export async function ocrImageBuffer(buffer: Buffer): Promise<string> {
  const worker = await getWorker();
  const { data } = await worker.recognize(buffer);
  return (data?.text || "").trim();
}

export async function ocrImageSegments(buffer: Buffer): Promise<Segment[]> {
  const text = normalizeText(await ocrImageBuffer(buffer));
  return text ? [{ text, loc: { kind: "none", label: "" } }] : [];
}

// One OCR string per page (index = page number - 1), capped at MAX_OCR_PAGES.
export async function ocrPdfPages(buffer: Buffer): Promise<string[]> {
  const { pdf } = await import("pdf-to-img");
  const document = await pdf(buffer, { scale: RASTER_SCALE });
  const worker = await getWorker();

  const pages: string[] = [];
  for await (const image of document) {
    if (pages.length >= MAX_OCR_PAGES) break;
    const { data } = await worker.recognize(image);
    pages.push((data?.text || "").trim());
  }
  return pages;
}
