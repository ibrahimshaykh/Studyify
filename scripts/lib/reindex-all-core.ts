// Decision logic of scripts/reindex-all.ts, with the database and Inngest behind `deps` (tested with fakes).
import { estimateEmbeddingRequests, QUOTA_LIMIT, targetLine, type DbTarget, type RolloutFlags } from "./rollout.ts";

export type ReindexNote = { id: string; userId: string; chunkCount?: number | null };
export type ReindexDeps = {
  target: DbTarget;
  embeddingModel: string;
  /** Counts within the --user scope. */
  summary(): Promise<{ notes: number; byStatus: string; current: number; oldChunks: number }>;
  /** Notes to queue (scope and --all already applied). */
  listTargets(): Promise<ReindexNote[]>;
  inngestMode: "dev" | "cloud" | "unconfigured";
  send(note: ReindexNote): Promise<void>;
  sleep(ms: number): Promise<void>;
  log(line: string): void;
};

export const SEND_GAP_MS = 1000;

/** Returns the process exit code. Sends only with --yes, within the quota guard (or --ignore-quota). */
export async function runReindexAll(flags: RolloutFlags, deps: ReindexDeps): Promise<number> {
  const line = (label: string, value: string | number) => deps.log(`${label.padEnd(34)}${value}`);
  deps.log(targetLine(deps.target));
  if (flags.user) line("scope:", `userId ${flags.user}`);

  const s = await deps.summary();
  const targets = await deps.listTargets();
  const students = new Set(targets.map((n) => n.userId)).size;
  const requests = estimateEmbeddingRequests(targets);
  line("embedding model:", deps.embeddingModel);
  line("notes:", `${s.notes} (${s.byStatus || "none"})`);
  line("  already on the current model:", s.current);
  line(`  to queue${flags.all ? " (--all)" : ""}:`, `${targets.length} across ${students} students`);
  line("chunks from other/older models:", s.oldChunks);
  line("estimated embedding requests:", `${requests} (guard ${QUOTA_LIMIT}; free tier 1,000/day)`);
  line("estimated send time:", `~${Math.ceil((targets.length * SEND_GAP_MS) / 1000)} s`);

  if (flags.dryRun) {
    deps.log("\n--dry-run: nothing sent.");
    return 0;
  }
  const overQuota = requests > QUOTA_LIMIT && !flags.ignoreQuota;
  if (!flags.yes) {
    deps.log(`\nWould send ${targets.length} reindex events to ${deps.target.name}. Re-run with --yes to send them.`);
    if (overQuota) deps.log(`(${requests} embedding requests is over the ${QUOTA_LIMIT} guard: --ignore-quota is also needed.)`);
    return 0;
  }
  if (overQuota) {
    deps.log(
      `\nRefusing: about ${requests} embedding requests is over the ${QUOTA_LIMIT}/run guard (free tier 1,000/day). ` +
        `Narrow it with --user=<id>, or pass --ignore-quota on a paid tier.`,
    );
    return 1;
  }
  if (deps.inngestMode === "unconfigured") {
    deps.log("\nINNGEST_EVENT_KEY is not set (or run with NODE_ENV=development to use the local Inngest dev server).");
    return 1;
  }

  deps.log(`\nsending to ${deps.inngestMode === "dev" ? "the local Inngest dev server" : "Inngest Cloud"}...`);
  let sent = 0;
  for (const note of targets) {
    await deps.send(note);
    sent++;
    if (sent % 25 === 0) deps.log(`  ${sent}/${targets.length}`);
    await deps.sleep(SEND_GAP_MS);
  }
  deps.log(`sent ${sent} reindex events.`);
  return 0;
}
