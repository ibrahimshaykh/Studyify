// Decision logic of scripts/migrate-conversations.ts, with the database behind `deps` (tested with fakes).
import { targetLine, type DbTarget, type RolloutFlags } from "./rollout.ts";

export type MigrateSummary = { conversations: number; withLegacy: number; legacyMessages: number; alreadyMigrated: number };
export type MigrateDeps = {
  target: DbTarget;
  /** Counts within the --user scope. */
  summary(): Promise<MigrateSummary>;
  /** The idempotent copy itself. */
  migrate(): Promise<{ inserted: number; existing: number }>;
  log(line: string): void;
};

/** Returns the process exit code. Writes only with --yes. */
export async function runMigrateConversations(flags: RolloutFlags, deps: MigrateDeps): Promise<number> {
  const line = (label: string, value: string | number) => deps.log(`${label.padEnd(34)}${value}`);
  deps.log(targetLine(deps.target));
  if (flags.user) line("scope:", `userId ${flags.user}`);

  const s = await deps.summary();
  const pending = Math.max(0, s.legacyMessages - s.alreadyMigrated);
  line("conversations:", s.conversations);
  line("  with legacy embedded messages:", s.withLegacy);
  line("legacy embedded messages:", s.legacyMessages);
  line("  already migrated:", s.alreadyMigrated);
  line("  still to migrate:", pending);

  if (flags.dryRun) {
    deps.log("\n--dry-run: nothing written.");
    return 0;
  }
  if (!flags.yes) {
    deps.log(`\nWould copy ${pending} legacy messages into ChatMessage on ${deps.target.name}. Re-run with --yes to write them.`);
    return 0;
  }
  const r = await deps.migrate();
  deps.log(`\nmigrated: ${r.inserted} inserted, ${r.existing} already present.`);
  return 0;
}
