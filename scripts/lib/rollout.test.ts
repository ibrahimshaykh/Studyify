// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { estimateEmbeddingRequests, isDevDatabase, parseRolloutFlags, QUOTA_LIMIT } from "./rollout.ts";
import { runReindexAll, type ReindexDeps, type ReindexNote } from "./reindex-all-core.ts";
import { runMigrateConversations, type MigrateDeps } from "./migrate-conversations-core.ts";

const TARGET = { name: "studify", host: "cluster0-shard-00-01.example.mongodb.net" };

describe("parseRolloutFlags", () => {
  it("defaults to a preview: no dry-run, no --yes", () => {
    expect(parseRolloutFlags([])).toEqual({ dryRun: false, yes: false, all: false, ignoreQuota: false });
  });
  it("reads every flag", () => {
    expect(parseRolloutFlags(["--dry-run", "--yes", "--all", "--ignore-quota", "--user=user_1"])).toEqual({
      dryRun: true,
      yes: true,
      all: true,
      ignoreQuota: true,
      user: "user_1",
    });
  });
  it("rejects an empty --user and unknown flags", () => {
    expect(() => parseRolloutFlags(["--user="])).toThrow(/--user/);
    expect(() => parseRolloutFlags(["--force"])).toThrow(/unknown option/i);
  });
});

describe("estimateEmbeddingRequests", () => {
  it("counts ceil(chunks / 50) per note and 4 for a note with no known chunk count", () => {
    expect(estimateEmbeddingRequests([{ chunkCount: 1 }, { chunkCount: 50 }, { chunkCount: 51 }, { chunkCount: 0 }, {}])).toBe(
      1 + 1 + 2 + 4 + 4,
    );
  });
});

describe("isDevDatabase", () => {
  it("accepts studify_dev and names containing dev or test only", () => {
    for (const n of ["studify_dev", "dev", "studify-test", "TEST_db"]) expect(isDevDatabase(n)).toBe(true);
    for (const n of ["studify", "prod", "studyify", ""]) expect(isDevDatabase(n)).toBe(false);
  });
});

// ---------------------------------------------------------------- reindex-all

function fakeReindexDb(notes: ReindexNote[], over: Partial<ReindexDeps> = {}) {
  const lines: string[] = [];
  const deps: ReindexDeps = {
    target: TARGET,
    embeddingModel: "gemini-embedding-2",
    summary: vi.fn(async () => ({ notes: notes.length, byStatus: `ready ${notes.length}`, current: 0, oldChunks: 7 })),
    listTargets: vi.fn(async () => notes),
    inngestMode: "cloud",
    send: vi.fn(async () => undefined),
    sleep: vi.fn(async () => undefined),
    log: (l: string) => lines.push(l),
    ...over,
  };
  return { deps, lines };
}
const notes = (n: number, chunkCount?: number): ReindexNote[] =>
  Array.from({ length: n }, (_, i) => ({ id: `n${i}`, userId: `u${i % 3}`, chunkCount }));

describe("runReindexAll", () => {
  it("prints the database name and host before anything else", async () => {
    const { deps, lines } = fakeReindexDb(notes(2, 10));
    await runReindexAll(parseRolloutFlags(["--dry-run"]), deps);
    expect(lines[0]).toBe(`database: studify on ${TARGET.host}`);
  });

  it("--dry-run sends nothing and exits 0", async () => {
    const { deps } = fakeReindexDb(notes(2, 10));
    expect(await runReindexAll(parseRolloutFlags(["--dry-run", "--yes"]), deps)).toBe(0);
    expect(deps.send).not.toHaveBeenCalled();
  });

  it("without --yes only previews and exits 0", async () => {
    const { deps, lines } = fakeReindexDb(notes(3, 10));
    expect(await runReindexAll(parseRolloutFlags([]), deps)).toBe(0);
    expect(deps.send).not.toHaveBeenCalled();
    expect(lines.join("\n")).toMatch(/would send 3 reindex events[\s\S]*--yes/i);
  });

  it("with --yes sends one event per note, paced 1 s apart", async () => {
    const { deps } = fakeReindexDb(notes(3, 10));
    expect(await runReindexAll(parseRolloutFlags(["--yes"]), deps)).toBe(0);
    expect(deps.send).toHaveBeenCalledTimes(3);
    expect(deps.sleep).toHaveBeenCalledWith(1000);
  });

  it("refuses over the embedding quota guard without --ignore-quota", async () => {
    // 151 notes x 4 (unknown chunk counts) = 604 > 600
    const { deps, lines } = fakeReindexDb(notes(151));
    expect(await runReindexAll(parseRolloutFlags(["--yes"]), deps)).toBe(1);
    expect(deps.send).not.toHaveBeenCalled();
    expect(lines.join("\n")).toContain(`604 embedding requests`);
    expect(lines.join("\n")).toContain("--ignore-quota");
  });

  it("stays within the guard at exactly the limit, and --ignore-quota overrides it", async () => {
    const atLimit = fakeReindexDb(notes(QUOTA_LIMIT / 4));
    expect(await runReindexAll(parseRolloutFlags(["--yes"]), atLimit.deps)).toBe(0);
    const over = fakeReindexDb(notes(151));
    expect(await runReindexAll(parseRolloutFlags(["--yes", "--ignore-quota"]), over.deps)).toBe(0);
    expect(over.deps.send).toHaveBeenCalledTimes(151);
  });

  it("refuses to send when Inngest is not configured", async () => {
    const { deps } = fakeReindexDb(notes(1, 10), { inngestMode: "unconfigured" });
    expect(await runReindexAll(parseRolloutFlags(["--yes"]), deps)).toBe(1);
    expect(deps.send).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------- migrate-conversations

function fakeMigrateDb() {
  const lines: string[] = [];
  const deps: MigrateDeps = {
    target: TARGET,
    summary: vi.fn(async () => ({ conversations: 4, withLegacy: 2, legacyMessages: 9, alreadyMigrated: 3 })),
    migrate: vi.fn(async () => ({ inserted: 6, existing: 3 })),
    log: (l: string) => lines.push(l),
  };
  return { deps, lines };
}

describe("runMigrateConversations", () => {
  it("prints the database name and host first; --dry-run writes nothing", async () => {
    const { deps, lines } = fakeMigrateDb();
    expect(await runMigrateConversations(parseRolloutFlags(["--dry-run", "--yes"]), deps)).toBe(0);
    expect(lines[0]).toBe(`database: studify on ${TARGET.host}`);
    expect(deps.migrate).not.toHaveBeenCalled();
  });

  it("without --yes only previews and exits 0", async () => {
    const { deps, lines } = fakeMigrateDb();
    expect(await runMigrateConversations(parseRolloutFlags([]), deps)).toBe(0);
    expect(deps.migrate).not.toHaveBeenCalled();
    expect(lines.join("\n")).toMatch(/would copy 6 legacy messages[\s\S]*--yes/i);
  });

  it("with --yes migrates", async () => {
    const { deps, lines } = fakeMigrateDb();
    expect(await runMigrateConversations(parseRolloutFlags(["--yes"]), deps)).toBe(0);
    expect(deps.migrate).toHaveBeenCalledTimes(1);
    expect(lines.join("\n")).toContain("6 inserted, 3 already present");
  });
});
