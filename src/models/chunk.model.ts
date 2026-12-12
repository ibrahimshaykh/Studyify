import { Schema, model, models, Model, type InferSchemaType } from "mongoose";

const chunkSchema = new Schema(
  {
    userId: { type: String, required: true, index: true },
    noteId: { type: Schema.Types.ObjectId, required: true, ref: "Note", index: true },
    text: { type: String, required: true },
    embedding: { type: [Number], required: true },
    chunkIndex: { type: Number, required: true },
    ingestVersion: { type: Number, required: true },
    embeddingModel: { type: String },
    sourceName: { type: String },
    sourceUrl: { type: String },
    loc: {
      kind: { type: String, enum: ["page", "slide", "rows", "section", "none"], required: true },
      start: { type: Number },
      end: { type: Number },
      label: { type: String, required: true },
    },
  },
  { timestamps: true }
);

chunkSchema.index({ noteId: 1, ingestVersion: 1, chunkIndex: 1 }, { unique: true });

export type ChunkDoc = InferSchemaType<typeof chunkSchema>;
export const Chunk = (models.Chunk as Model<ChunkDoc>) || model<ChunkDoc>("Chunk", chunkSchema);
