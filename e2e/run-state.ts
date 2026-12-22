import fs from "node:fs";
import { AUTH_DIR, RUN_STATE, type FixtureKind } from "./paths";

/** Everything the run created, so the teardown can delete it through the app. */
export type RunState = {
  notes: Partial<Record<FixtureKind | "url", string>>;
  /** Note ids created but not matched to a fixture (deleted too). */
  extraNotes: string[];
  conversations: string[];
  /** The e2e user's Clerk id (from a listed note), for the leftover check. */
  userId?: string;
  /** Notes the teardown deleted (kept for the leftover check). */
  deletedNotes?: string[];
};

export function readRunState(): RunState {
  try {
    const raw = JSON.parse(fs.readFileSync(RUN_STATE, "utf8")) as Partial<RunState>;
    return { ...raw, notes: raw.notes ?? {}, extraNotes: raw.extraNotes ?? [], conversations: raw.conversations ?? [] };
  } catch {
    return { notes: {}, extraNotes: [], conversations: [] };
  }
}

export function updateRunState(change: (s: RunState) => void): RunState {
  const state = readRunState();
  change(state);
  fs.mkdirSync(AUTH_DIR, { recursive: true });
  fs.writeFileSync(RUN_STATE, JSON.stringify(state, null, 2));
  return state;
}

/**
 * Called once per `playwright test` invocation (global setup). Ids recorded by an earlier invocation are
 * never reused: a run killed before its teardown leaves them behind, and reusing them would let the
 * upload test pass on old Ready rows without uploading anything. They move to `extraNotes`, which the
 * upload test deletes before it starts and the teardown deletes as well. Retries within this invocation
 * still reuse what its first attempt recorded.
 */
export function retireRecordedNotes(): void {
  updateRunState((s) => {
    const leftovers = Object.values(s.notes).filter((id): id is string => !!id);
    s.extraNotes = [...new Set([...s.extraNotes, ...leftovers])];
    s.notes = {};
  });
}
