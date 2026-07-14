import { z } from "zod";

export const conversationIdParamSchema = z
  .string()
  .regex(/^[0-9a-fA-F]{24}$/, "Invalid conversation id");
