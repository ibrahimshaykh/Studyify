import { Schema, model, models, Model, type InferSchemaType } from "mongoose";

const citationSchema = new Schema(
  {
    id: { type: String, required: true },
    noteId: { type: String, required: true },
    sourceName: { type: String, required: true },
    sourceUrl: { type: String },
    // "" for sources without a location (TXT, OCR'd images, text before the first heading).
    locLabel: { type: String, default: "" },
    // "" on migrated legacy citations (scripts/migrate-conversations.ts).
    snippet: { type: String, default: "" },
    score: { type: Number, required: true },
    // Absent on citations saved before the PDF source panel.
    chunkId: { type: String },
    page: { type: new Schema({ start: Number, end: Number }, { _id: false }), default: undefined },
  },
  { _id: false }
);

const chatMessageSchema = new Schema(
  {
    conversationId: { type: Schema.Types.ObjectId, required: true, ref: "Conversation" },
    userId: { type: String, required: true },
    role: { type: String, enum: ["user", "assistant"], required: true },
    parts: { type: [Schema.Types.Mixed], default: [] }, // UIMessage parts, stored as JSON
    citations: { type: [citationSchema], default: [] },
    model: { type: String },
    truncated: { type: Boolean, default: false },
  },
  { timestamps: true }
);

chatMessageSchema.index({ conversationId: 1, createdAt: 1 });
chatMessageSchema.index({ userId: 1 });
// Distinct students with a recent message (the daily allowance's active-student count).
chatMessageSchema.index({ createdAt: 1, userId: 1 });

export type ChatMessageDoc = InferSchemaType<typeof chatMessageSchema>;
export const ChatMessage =
  (models.ChatMessage as Model<ChatMessageDoc>) ||
  model<ChatMessageDoc>("ChatMessage", chatMessageSchema);
