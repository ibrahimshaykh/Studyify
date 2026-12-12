import { Schema, model, models, Model, type InferSchemaType } from "mongoose";

const noteSchema = new Schema(
  {
    userId: { type: String, required: true, index: true },
    title: { type: String, required: true },
    storageKey: { type: String, required: true }, // Vercel Blob key/URL
    fileType: {
      type: String,
      required: true,
      enum: ["pdf", "pptx", "docx", "txt", "image", "csv", "html"],
    },
    sourceType: { type: String, enum: ["file", "url"], default: "file" },
    sourceUrl: { type: String },
    sizeBytes: { type: Number, required: true },
    status: {
      type: String,
      enum: ["processing", "ready", "failed"],
      default: "processing",
    },
    stage: {
      type: String,
      enum: ["queued", "extracting", "embedding", "finalizing", "reindexing", "waiting"],
    },
    // When indexing paused by the embedding rate limit resumes (stage "waiting"), or when a note that
    // failed with EMBEDDING_LIMIT can be retried.
    resumeAt: { type: Date },
    errorMessage: { type: String },
    errorCode: { type: String },
    chunkCount: { type: Number, default: 0 },
    ingestVersion: { type: Number, default: 0 },
    embeddingModel: { type: String },
    truncated: { type: Boolean, default: false },
    extractedText: { type: String, default: "" },
  },
  { timestamps: true }
);

noteSchema.index({ userId: 1, createdAt: -1 });

export type NoteDoc = InferSchemaType<typeof noteSchema>;
export const Note = (models.Note as Model<NoteDoc>) || model<NoteDoc>("Note", noteSchema);
