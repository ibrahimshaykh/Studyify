export type LocKind = "page" | "slide" | "rows" | "section" | "none";

export type Loc = { kind: LocKind; start?: number; end?: number; label: string };

export type Segment = { text: string; loc: Loc };

export type ChunkDraft = { text: string; loc: Loc; chunkIndex: number };

export type PageRange = { start: number; end: number };

export type Citation = {
  id: string;
  noteId: string;
  sourceName: string;
  sourceUrl?: string;
  locLabel: string;
  snippet: string;
  score: number;
  /** The chunk this citation came from (absent on citations saved before it existed). */
  chunkId?: string;
  /** PDF pages the chunk spans; set only for PDF (`loc.kind === "page"`) sources. */
  page?: PageRange;
};

/** "waiting": indexing is paused by the embedding rate limit until the note's `resumeAt`. */
export type NoteStage = "queued" | "extracting" | "embedding" | "finalizing" | "reindexing" | "waiting";

export type IngestErrorCode =
  | "EMPTY_CONTENT"
  | "UNSUPPORTED_FILE"
  | "EXTRACTION_FAILED"
  | "EMBEDDING_FAILED"
  | "EMBEDDING_LIMIT"
  | "URL_INVALID"
  | "URL_BLOCKED"
  | "URL_TIMEOUT"
  | "URL_TOO_LARGE"
  | "URL_UNSUPPORTED_TYPE"
  | "URL_HTTP_ERROR"
  | "URL_NO_CONTENT"
  | "INTERNAL";

export const INGEST_ERROR_MESSAGES: Record<IngestErrorCode, string> = {
  EMPTY_CONTENT: "We couldn't find any readable text in this file.",
  UNSUPPORTED_FILE: "This file type isn't supported.",
  EXTRACTION_FAILED: "We couldn't read this file. It may be corrupted or protected.",
  EMBEDDING_FAILED: "We couldn't index this note right now. Please try again in a moment.",
  EMBEDDING_LIMIT: "Indexing limit reached.",
  URL_INVALID: "That doesn't look like a valid web address.",
  URL_BLOCKED: "That address can't be fetched.",
  URL_TIMEOUT: "The website took too long to respond.",
  URL_TOO_LARGE: "That page is too large to import.",
  URL_UNSUPPORTED_TYPE: "That link doesn't point to a web page or text document.",
  URL_HTTP_ERROR: "The website returned an error when we tried to load it.",
  URL_NO_CONTENT: "We couldn't find enough readable text on that page.",
  INTERNAL: "Something went wrong while processing this note. Please try again.",
};
