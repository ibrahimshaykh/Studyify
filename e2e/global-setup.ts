import { clerkSetup } from "@clerk/testing/playwright";
import { buildFixtures } from "./fixtures/build-fixtures";
import { retireRecordedNotes } from "./run-state";

const INNGEST_DEV = "http://127.0.0.1:8288/dev";

/** Ingestion runs in the Inngest dev server (`npm run dev` starts it): fail early if `ingest-note` isn't registered. */
async function assertIngestRegistered(): Promise<void> {
  const deadline = Date.now() + 120_000;
  let last = "";
  while (Date.now() < deadline) {
    try {
      const res = await fetch(INNGEST_DEV);
      last = await res.text();
      if (/"name":\s*"ingest-note"/.test(last)) return;
    } catch (err) {
      last = String(err);
    }
    await new Promise((r) => setTimeout(r, 3_000));
  }
  throw new Error(`The Inngest dev server at ${INNGEST_DEV} has no "ingest-note" function (is \`npm run dev\` running?).`);
}

export default async function globalSetup(): Promise<void> {
  for (const name of ["E2E_CLERK_USER_USERNAME", "E2E_CLERK_USER_PASSWORD"]) {
    if (!process.env[name]) throw new Error(`${name} is not set (see .env.local.example).`);
  }
  // Fetches a Clerk testing token (bot-protection bypass) with CLERK_SECRET_KEY from .env.local.
  await clerkSetup();
  buildFixtures();
  // Notes recorded by an earlier, possibly interrupted, invocation are deleted, never reused.
  retireRecordedNotes();
  // A deployed target (playwright.prod.config.ts) ingests on Inngest Cloud, not the local dev server.
  if (!process.env.E2E_BASE_URL) await assertIngestRegistered();
}
