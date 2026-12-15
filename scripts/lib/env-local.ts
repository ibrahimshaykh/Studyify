// Loads .env.local into process.env for scripts and live tests (Next.js does this for the app).
// Existing environment variables win. Values are never printed.
import { readFileSync } from "node:fs";
import path from "node:path";

export function loadEnvLocal(file = path.join(process.cwd(), ".env.local")): void {
  let text = "";
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return;
  }
  for (const line of text.split(/\r?\n/)) {
    if (line.trimStart().startsWith("#")) continue;
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (!m) continue;
    let v = m[2];
    if (/^(".*"|'.*')$/.test(v)) v = v.slice(1, -1);
    if (process.env[m[1]] === undefined) process.env[m[1]] = v;
  }
}
