import { Schema, model, models, type InferSchemaType } from "mongoose";

const summarySchema = new Schema(
  {
    userId: { type: String, required: true, index: true },
    noteId: { type: Schema.Types.ObjectId, required: true, ref: "Note" },
    content: { type: String, required: true },
  },
  { timestamps: true }
);

summarySchema.index({ userId: 1, noteId: 1 }, { unique: true });

export type SummaryDoc = InferSchemaType<typeof summarySchema>;
export const Summary = models.Summary || model("Summary", summarySchema);
