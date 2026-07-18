#!/usr/bin/env node
/**
 * Runs the full local dev stack with one command (`npm run dev`):
 *   - the Next.js dev server (stdio inherited, so its output looks normal)
 *   - the Inngest dev worker, which processes note uploads in the background
 *
 * Without the worker, the app looks fine but every note upload fails with
 * "Failed to queue note processing" — and it has crashed on its own under
 * heavy system load before (executor i/o timeout), so it's supervised here:
 * crashes restart after 3s. Three immediate exits in a row stop the
 * restarts (usually means its port is already taken by another instance).
 */
import { spawn } from "node:child_process";

const children = new Set();
let shuttingDown = false;

function shutdown(code) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) child.kill();
  process.exit(code);
}

process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));

function prefixPipe(stream, out, tag) {
  stream.on("data", (data) => {
    const lines = String(data).split("\n").filter((line) => line.trim().length > 0);
    if (lines.length) out.write(lines.map((line) => `${tag} ${line}`).join("\n") + "\n");
  });
}

function superviseInngest() {
  let quickExits = 0;
  const launch = () => {
    if (shuttingDown) return;
    const child = spawn("npx inngest-cli@latest dev -u http://localhost:3000/api/inngest", {
      shell: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    children.add(child);
    const startedAt = Date.now();
    prefixPipe(child.stdout, process.stdout, "[inngest]");
    prefixPipe(child.stderr, process.stderr, "[inngest]");
    child.on("exit", (code) => {
      children.delete(child);
      if (shuttingDown) return;
      quickExits = Date.now() - startedAt < 2000 ? quickExits + 1 : 0;
      if (quickExits >= 3) {
        console.error(
          "[dev] inngest keeps exiting immediately (port 8288 already in use?). Not restarting — run `npm run dev:inngest` manually once that's resolved."
        );
        return;
      }
      console.error(`[dev] inngest exited (code ${code}); restarting in 3s…`);
      setTimeout(launch, 3000);
    });
  };
  launch();
}

const next = spawn("npx next dev", { shell: true, stdio: "inherit" });
children.add(next);
next.on("exit", (code) => shutdown(code ?? 0));

superviseInngest();
