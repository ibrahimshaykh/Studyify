// Atlas Vector Search index for the `chunks` collection (spec §5.12).
// Imported by scripts/ensure-vector-index.ts under `node --experimental-strip-types`:
// keep it type-only on `mongodb` and free of TS-only runtime syntax.
import type { Collection, Document } from "mongodb";

export function VECTOR_INDEX_DEFINITION(dims: number): Document {
  return {
    fields: [
      { type: "vector", path: "embedding", numDimensions: dims, similarity: "cosine" },
      { type: "filter", path: "userId" },
      { type: "filter", path: "noteId" },
    ],
  };
}

export type EnsureResult = {
  action: "exists" | "created" | "recreated" | "missing";
  queryable: boolean;
};

export type Listed = Document & { name: string; queryable?: boolean; latestDefinition?: Document };

const POLL_MS = 2000;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

// Order-insensitive comparison of the parts that matter.
function signature(def: Document | undefined): string {
  const fields: Document[] = Array.isArray(def?.fields) ? def.fields : [];
  return JSON.stringify(
    fields
      .map((f) => [f.type, f.path, f.numDimensions ?? null, f.similarity ?? null])
      .sort((a, b) => String(a[1]).localeCompare(String(b[1]))),
  );
}

/** True when a listed index has the wanted definition for `dims` (Atlas lists it as `latestDefinition`). */
export function indexMatches(listed: Document, dims: number): boolean {
  const def: unknown = listed.latestDefinition;
  const actual = def && typeof def === "object" ? (def as Document) : undefined;
  return signature(actual) === signature(VECTOR_INDEX_DEFINITION(dims));
}

/** A search index can't be created on a collection that doesn't exist yet: create it, tolerating NamespaceExists. */
export async function ensureCollection(
  db: { createCollection: (name: string) => Promise<unknown> },
  name: string,
): Promise<void> {
  try {
    await db.createCollection(name);
  } catch (err) {
    const e = err as { code?: unknown; codeName?: unknown } | null;
    if (e?.code === 48 || e?.codeName === "NamespaceExists") return;
    throw err;
  }
}

/** Another process created the same index first (Atlas code 68, IndexAlreadyExists). */
function alreadyExists(err: unknown): boolean {
  const e = err as { code?: unknown; codeName?: unknown; message?: unknown } | null;
  if (e?.code === 68 || e?.codeName === "IndexAlreadyExists") return true;
  return typeof e?.message === "string" && /already exists|duplicate index/i.test(e.message);
}

async function find(collection: Collection, name: string): Promise<Listed | undefined> {
  const all = (await collection.listSearchIndexes().toArray()) as Listed[];
  return all.find((i) => i.name === name);
}

async function waitFor(
  collection: Collection,
  name: string,
  done: (i: Listed | undefined) => boolean,
  timeoutMs: number,
  what: string,
): Promise<Listed | undefined> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const idx = await find(collection, name);
    if (done(idx)) return idx;
    if (Date.now() >= deadline) {
      throw new Error(`Vector index "${name}" ${what} after ${timeoutMs}ms`);
    }
    await sleep(POLL_MS);
  }
}

export async function ensureVectorIndex(
  collection: Collection,
  opts: { name: string; dims: number; checkOnly?: boolean; timeoutMs?: number },
): Promise<EnsureResult> {
  const { name, dims, checkOnly = false, timeoutMs = 300_000 } = opts;
  const wanted = VECTOR_INDEX_DEFINITION(dims);
  const current = await find(collection, name);

  const matches = current && indexMatches(current, dims);

  if (checkOnly) {
    if (!current) return { action: "missing", queryable: false };
    return { action: "exists", queryable: Boolean(matches && current.queryable) };
  }

  let action: EnsureResult["action"] = "exists";
  if (!current || !matches) {
    if (current) {
      // Index type/dimensions can't be updated in place: drop, wait until gone, recreate.
      await collection.dropSearchIndex(name);
      await waitFor(collection, name, (i) => !i, timeoutMs, "was not dropped");
      action = "recreated";
    } else {
      action = "created";
    }
    try {
      await collection.createSearchIndex({ name, type: "vectorSearch", definition: wanted });
    } catch (err) {
      // A concurrent creator won the race: fine, wait for that index like for ours.
      if (!alreadyExists(err)) throw err;
    }
  } else if (current.queryable) {
    return { action: "exists", queryable: true };
  }

  const ready = await waitFor(collection, name, (i) => Boolean(i?.queryable), timeoutMs, "not queryable");
  return { action, queryable: Boolean(ready?.queryable) };
}
