import type { IngestErrorCode } from "./types";

export class IngestError extends Error {
  readonly code: IngestErrorCode;
  constructor(code: IngestErrorCode, detail?: string) {
    super(detail ? `${code}: ${detail}` : code);
    this.name = "IngestError";
    this.code = code;
  }
}
