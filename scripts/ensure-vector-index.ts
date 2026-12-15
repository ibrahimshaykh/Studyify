// Usage: npm run rag:index [-- --check]
// Runs under `node --experimental-strip-types`: relative .ts imports only.
import { readFileSync } from "node:fs";
import dns from "node:dns";
import { MongoClient } from "mongodb";
import { ensureCollection, ensureVectorIndex } from "../src/lib/rag/vector-index.ts";

function loadEnvLocal() {
  let text = "";
  try {
    text = readFileSync(".env.local", "utf8");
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

async function main() {
  loadEnvLocal();
  const checkOnly = process.argv.includes("--check");
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    console.error("MONGODB_URI is not set (.env.local or environment).");
    process.exit(1);
  }
  const servers = (process.env.MONGODB_DNS_SERVERS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (servers.length) dns.setServers(servers);

  const name = process.env.VECTOR_INDEX || "chunk_vector_index";
  const dims = Number(process.env.EMBEDDING_DIMS || 768);
  if (!Number.isInteger(dims) || dims <= 0) {
    console.error("EMBEDDING_DIMS must be a positive integer.");
    process.exit(1);
  }

  const client = new MongoClient(uri);
  try {
    await client.connect();
    const db = client.db();
    // A search index can't be created on a missing collection (fresh databases have no chunks yet).
    if (!checkOnly) await ensureCollection(db, "chunks");
    const collection = db.collection("chunks");
    const r = await ensureVectorIndex(collection, { name, dims, checkOnly });
    console.log(`index "${name}" (${dims} dims): ${r.action}, queryable=${r.queryable}`);
    if (checkOnly && (r.action === "missing" || !r.queryable)) process.exitCode = 1;
  } finally {
    await client.close();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
});
