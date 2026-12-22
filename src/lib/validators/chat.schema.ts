import { z } from "zod";
import type { UIMessage } from "ai";
import { resolveModelId, type ModelId } from "@/lib/ai/models";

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

// Strict: unknown fields (e.g. usage or allowance numbers) are rejected, never trusted.
export const chatRequestSchema = z.strictObject({
  conversationId: objectId.optional(),
  message: userMessageSchema,
  noteIds: z.array(objectId).max(20).optional(),
  // Retired ids from old clients/conversations alias to the default; anything else is rejected.
  model: z
    .string()
    .transform((m, ctx) => {
      const id = resolveModelId(m);
      if (!id) ctx.addIssue({ code: "custom", message: "Unknown model" });
      return id as ModelId;
    }),
  // The browser's IANA zone, for the daily allowance's local-midnight reset (Intl-checked by the route; else UTC).
  timeZone: z.string().max(64).optional(),
});

// The schema guarantees a text-only user message, which is a valid UIMessage.
export type ChatRequest = Omit<z.infer<typeof chatRequestSchema>, "message" | "model"> & {
  message: UIMessage;
  model: ModelId;
};
