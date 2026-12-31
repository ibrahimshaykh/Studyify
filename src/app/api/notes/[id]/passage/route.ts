import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { connectDB } from "@/lib/db";
import { Note } from "@/models/note.model";
import { Chunk } from "@/models/chunk.model";
import { noteIdParamSchema } from "@/lib/validators/note.schema";
import type { PassageResponse } from "@/lib/chat/pdf-citation";
import type { Loc } from "@/lib/rag/types";

type RouteContext = { params: Promise<{ id: string }> };

function errorJson(code: string, message: string, status: number) {
  return NextResponse.json({ error: { code, message } }, { status });
}

/**
 * What the chat's PDF source panel needs to show a citation: the note's PDF and, when `?chunk=` names a
 * live chunk of it, that chunk's full text and pages (to highlight). Owner-scoped: another user's note
 * looks the same as a missing one, and a stale or foreign chunk just yields `text: null`.
 */
export async function GET(request: Request, { params }: RouteContext) {
  const { userId } = await auth();
  if (!userId) return errorJson("UNAUTHORIZED", "Unauthorized", 401);

  const { id } = await params;
  const parsed = noteIdParamSchema.safeParse(id);
  if (!parsed.success) return errorJson("INVALID_ID", "Invalid note id.", 400);

  const chunkParam = new URL(request.url).searchParams.get("chunk");
  const chunkId = chunkParam === null ? null : noteIdParamSchema.safeParse(chunkParam);
  if (chunkId && !chunkId.success) return errorJson("INVALID_ID", "Invalid chunk id.", 400);

  await connectDB();

  const note = await Note.findOne({ _id: parsed.data, userId, fileType: "pdf", status: "ready" })
    .select("storageKey title ingestVersion")
    .lean();
  if (!note) return errorJson("NOT_FOUND", "Note not found.", 404);

  const body: PassageResponse = { fileUrl: note.storageKey, title: note.title, text: null, page: null };

  if (chunkId?.success) {
    const chunk = await Chunk.findOne({ _id: chunkId.data, noteId: parsed.data, userId, ingestVersion: note.ingestVersion })
      .select("text loc")
      .lean<{ text: string; loc?: Loc | null } | null>();
    if (chunk) {
      body.text = chunk.text;
      const loc = chunk.loc;
      if (loc?.kind === "page" && typeof loc.start === "number") body.page = { start: loc.start, end: loc.end ?? loc.start };
    }
  }

  return NextResponse.json(body, { headers: { "Cache-Control": "private, no-store" } });
}
