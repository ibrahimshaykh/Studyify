import { Schema, model, models, Model, type InferSchemaType } from "mongoose";

const messageSchema = new Schema(
  {
    role: { type: String, enum: ["user", "assistant"], required: true },
    content: { type: String, required: true },
    sourceNoteIds: [{ type: Schema.Types.ObjectId, ref: "Note" }],
  },
  { timestamps: true }
);

const conversationSchema = new Schema(
  {
    userId: { type: String, required: true, index: true },
    title: { type: String, default: "New conversation" },
    messages: [messageSchema], // legacy; read only for one-time migration to ChatMessage
    noteIds: [{ type: Schema.Types.ObjectId, ref: "Note" }],
    lastModel: { type: String, default: "llama-3.1-8b-instant" },
  },
  { timestamps: true }
);

export type ConversationDoc = InferSchemaType<typeof conversationSchema>;
export const Conversation =
  (models.Conversation as Model<ConversationDoc>) ||
  model<ConversationDoc>("Conversation", conversationSchema);
