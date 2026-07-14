import { Schema, model, models, Model, type InferSchemaType } from "mongoose";

const noteSchema = new Schema(
  {
    userId: { type: String, required: true, index: true },
    title: { type: String, required: true },
    storageKey: { type: String, required: true }, // Vercel Blob key/URL
    fileType: {
      type: String,
      required: true,
      enum: ["pdf", "pptx", "docx", "txt", "image"],
    },
    sizeBytes: { type: Number, required: true },
    status: {
      type: String,
      enum: ["processing", "ready", "failed"],
      default: "processing",
    },
    extractedText: { type: String, default: "" },
  },
  { timestamps: true }
);

export type NoteDoc = InferSchemaType<typeof noteSchema>;
export const Note = (models.Note as Model<NoteDoc>) || model<NoteDoc>("Note", noteSchema);
