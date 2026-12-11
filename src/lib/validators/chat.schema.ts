import { z } from "zod";
import type { UIMessage } from "ai";
import { isModelId, type ModelId } from "@/lib/ai/models";

export const conversationIdParamSchema = z
  .string()
  .regex(/^[0-9a-fA-F]{24}$/, "Invalid conversation id");

const objectId = z.string().regex(/^[0-9a-fA-F]{24}$/, "Invalid id");

const userMessageSchema = z
  .object({
    id: z.string().min(1).max(128),
    role: z.literal("user"),
    parts: z.array(z.looseObject({ type: z.string() })).min(1).max(50),
  })
  .superRefine((m, ctx) => {
    const texts = m.parts.filter((p) => p.type === "text") as { text?: unknown }[];
    if (texts.length === 0 || texts.some((p) => typeof p.text !== "string")) {
      ctx.addIssue({ code: "custom", message: "Message needs a text part" });
      return;
    }
    const total = texts.reduce((n, p) => n + (p.text as string).length, 0);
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

export type ChatRequest = Omit<z.infer<typeof chatRequestSchema>, "message" | "model"> & {
  message: UIMessage;
  model: ModelId;
};
