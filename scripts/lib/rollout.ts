// Shared guard rails for the rollout scripts (reindex-all, migrate-conversations) and the live eval.
// Pure: no database or app imports, so it runs under `node --experimental-strip-types` and in Vitest.

export type RolloutFlags = { dryRun: boolean; yes: boolean; all: boolean; ignoreQuota: boolean; user?: string };
export type DbTarget = { name: string; host: string };

/** Texts per embedding request (EMBED_BATCH_SIZE in ingest-note). */
export const EMBED_TEXTS_PER_REQUEST = 50;
/** Requests assumed for a note whose chunk count is unknown (never indexed by this pipeline). */
export const UNKNOWN_NOTE_REQUESTS = 4;
/** Gemini embedding free tier is 1,000 requests/day: one run may use at most this many without --ignore-quota. */
export const QUOTA_LIMIT = 600;

const KNOWN = new Set(["--dry-run", "--yes", "--all", "--ignore-quota"]);

export function parseRolloutFlags(argv: string[]): RolloutFlags {
  const flags: RolloutFlags = { dryRun: false, yes: false, all: false, ignoreQuota: false };
  for (const a of argv) {
    if (a.startsWith("--user=")) {
      const user = a.slice("--user=".length).trim();
      if (!user) throw new Error("--user needs a userId");
      flags.user = user;
    } else if (KNOWN.has(a)) {
      if (a === "--dry-run") flags.dryRun = true;
      if (a === "--yes") flags.yes = true;
      if (a === "--all") flags.all = true;
      if (a === "--ignore-quota") flags.ignoreQuota = true;
    } else {
      throw new Error(`unknown option ${a}`);
    }
  }
  return flags;
}

export function estimateEmbeddingRequests(notes: { chunkCount?: number | null }[]): number {
  return notes.reduce(
    (n, note) => n + (note.chunkCount && note.chunkCount > 0 ? Math.ceil(note.chunkCount / EMBED_TEXTS_PER_REQUEST) : UNKNOWN_NOTE_REQUESTS),
    0,
  );
}

/** Live scripts that write throwaway data only run against a development or test database. */
export function isDevDatabase(name: string): boolean {
  return name === "studify_dev" || /dev|test/i.test(name);
}

export function targetLine(t: DbTarget): string {
  return `database: ${t.name} on ${t.host}`;
}
