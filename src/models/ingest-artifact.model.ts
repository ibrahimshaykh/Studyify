import { Schema, model, models, Model, type InferSchemaType } from "mongoose";

// Intermediate ingestion data (segments, chunk drafts) between Inngest steps.
// Step outputs carry only ids/counts; the payload lives here (spec §7).
const ingestArtifactSchema = new Schema({
  noteId: { type: Schema.Types.ObjectId, required: true, ref: "Note" },
  version: { type: Number, required: true },
  kind: { type: String, enum: ["segments", "chunks"], required: true },
  data: { type: Schema.Types.Mixed, required: true },
  createdAt: { type: Date, default: Date.now },
});

ingestArtifactSchema.index({ createdAt: 1 }, { expireAfterSeconds: 86_400 });
ingestArtifactSchema.index({ noteId: 1, version: 1, kind: 1 }, { unique: true });

export type IngestArtifactDoc = InferSchemaType<typeof ingestArtifactSchema>;
export const IngestArtifact =
  (models.IngestArtifact as Model<IngestArtifactDoc>) ||
  model<IngestArtifactDoc>("IngestArtifact", ingestArtifactSchema, "ingest_artifacts");
