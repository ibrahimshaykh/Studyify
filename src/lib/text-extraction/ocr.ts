import { createWorker, type Worker } from "tesseract.js";
import { MAX_OCR_PAGES } from "@/lib/constants";

const RASTER_SCALE = 2; // higher = sharper page image = better OCR (but slower)

let workerPromise: Promise<Worker> | null = null;

// One shared Tesseract worker, created on first use, reused across calls within
// the same serverless instance's lifetime.
async function getWorker(): Promise<Worker> {
  if (!workerPromise) {
    workerPromise = createWorker("eng");
  }
  return workerPromise;
}

export async function ocrImageBuffer(buffer: Buffer): Promise<string> {
  const worker = await getWorker();
  const { data } = await worker.recognize(buffer);
  return (data?.text || "").trim();
}

export async function ocrPdfBuffer(buffer: Buffer): Promise<string> {
  const { pdf } = await import("pdf-to-img");
  const document = await pdf(buffer, { scale: RASTER_SCALE });
  const worker = await getWorker();

  const parts: string[] = [];
  let page = 0;
  for await (const image of document) {
    if (page >= MAX_OCR_PAGES) break;
    const { data } = await worker.recognize(image);
    const text = (data?.text || "").trim();
    if (text) parts.push(text);
    page++;
  }
  return parts.join("\n\n").trim();
}
