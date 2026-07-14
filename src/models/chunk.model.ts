import { Schema, model, models, Model, type InferSchemaType } from "mongoose";

const chunkSchema = new Schema(
  {
    userId: { type: String, required: true, index: true },
    noteId: { type: Schema.Types.ObjectId, required: true, ref: "Note", index: true },
    text: { type: String, required: true },
    embedding: { type: [Number], required: true },
    chunkIndex: { type: Number, required: true },
  },
  { timestamps: true }
);

export type ChunkDoc = InferSchemaType<typeof chunkSchema>;
export const Chunk = (models.Chunk as Model<ChunkDoc>) || model<ChunkDoc>("Chunk", chunkSchema);
