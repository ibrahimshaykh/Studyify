import { z } from "zod";
import type { UIMessage } from "ai";
import { isModelId, type ModelId } from "@/lib/ai/models";

export const conversationIdParamSchema = z
  .string()
  .regex(/^[0-9a-fA-F]{24}$/, "Invalid conversation id");

const objectId = z.string().regex(/^[0-9a-fA-F]{24}$/, "Invalid id");

const textPartSchema = z.strictObject({ type: z.literal("text"), text: z.string() });

const userMessageSchema = z
  .strictObject({
    id: z.string().min(1).max(128),
    role: z.literal("user"),
    parts: z.array(textPartSchema).min(1).max(10),
  })
  .superRefine((m, ctx) => {
    const total = m.parts.reduce((n, p) => n + p.text.length, 0);
    if (total === 0 || total > 4000) {
      ctx.addIssue({ code: "custom", message: "Message must be 1-4000 characters" });
    }
  });

export const chatRequestSchema = z.object({
  conversationId: objectId.optional(),
  message: userMessageSchema,
  noteIds: z.array(objectId).max(20).optional(),
  model: z.string().refine(isModelId, "Unknown model"),
});

// The schema guarantees a text-only user message, which is a valid UIMessage.
export type ChatRequest = Omit<z.infer<typeof chatRequestSchema>, "message" | "model"> & {
  message: UIMessage;
  model: ModelId;
};
