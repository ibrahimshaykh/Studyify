import { IngestArtifact } from "@/models/ingest-artifact.model";

export type ArtifactKind = "segments" | "chunks";

/** Upsert: a retried step overwrites its own artifact instead of failing on the unique index. */
export async function putArtifact(noteId: string, version: number, kind: ArtifactKind, data: unknown): Promise<void> {
  await IngestArtifact.updateOne(
    { noteId, version, kind },
    { $set: { data, createdAt: new Date() } },
    { upsert: true },
  );
}

/** Throws if missing. `slice: [skip, limit]` projects part of an array payload. */
export async function getArtifact<T>(
  noteId: string,
  version: number,
  kind: ArtifactKind,
  opts: { slice?: [number, number] } = {},
): Promise<T> {
  const projection = opts.slice ? { data: { $slice: opts.slice } } : undefined;
  const doc = await IngestArtifact.findOne({ noteId, version, kind }, projection).lean();
  if (!doc) throw new Error(`ingest artifact missing: ${kind} v${version} of note ${noteId}`);
  return doc.data as T;
}

/** Deletes every artifact of the note, or only those of one `version`. */
export async function deleteArtifacts(noteId: string, version?: number): Promise<void> {
  await IngestArtifact.deleteMany(version === undefined ? { noteId } : { noteId, version });
}
