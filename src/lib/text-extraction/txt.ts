import type { Segment } from "@/lib/rag/types";
import { normalizeText } from "./normalize";

export function extractTxtSegments(buffer: Buffer): Segment[] {
  const text = normalizeText(buffer.toString("utf-8"));
  return text ? [{ text, loc: { kind: "none", label: "" } }] : [];
}
