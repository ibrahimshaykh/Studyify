import { createWorker, type Worker } from "tesseract.js";
import { MAX_OCR_PAGES } from "@/lib/constants";
import type { Segment } from "@/lib/rag/types";
import { normalizeText } from "./normalize";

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
