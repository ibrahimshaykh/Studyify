import { Schema, model, models, Model, type InferSchemaType } from "mongoose";

const mcqSchema = new Schema(
  {
    question: { type: String, required: true },
    options: { type: [String], required: true },
    correctIndex: { type: Number, required: true },
    explanation: { type: String, required: true },
  },
  { _id: false }
);

const saqSchema = new Schema(
  {
    question: { type: String, required: true },
    answer: { type: String, required: true },
  },
  { _id: false }
);

const quizSchema = new Schema(
  {
    userId: { type: String, required: true, index: true },
    noteId: { type: Schema.Types.ObjectId, required: true, ref: "Note" },
    mcqs: { type: [mcqSchema], default: [] },
    saqs: { type: [saqSchema], default: [] },
    attempts: [
      {
        score: Number,
        total: Number,
        takenAt: { type: Date, default: Date.now },
      },
    ],
    aiModel: { type: String }, // never name a schema field "model" — collides with Mongoose's Document.model() method
    truncated: { type: Boolean, default: false },
  },
  { timestamps: true }
);

quizSchema.index({ userId: 1, noteId: 1 }, { unique: true });

export type QuizDoc = InferSchemaType<typeof quizSchema>;
export const Quiz = (models.Quiz as Model<QuizDoc>) || model<QuizDoc>("Quiz", quizSchema);
