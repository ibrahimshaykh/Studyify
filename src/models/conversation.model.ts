import { Schema, model, models, type InferSchemaType } from "mongoose";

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
    messages: [messageSchema],
  },
  { timestamps: true }
);

export type ConversationDoc = InferSchemaType<typeof conversationSchema>;
export const Conversation =
  models.Conversation || model("Conversation", conversationSchema);
