import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { connectDB } from "@/lib/db";
import { Note } from "@/models/note.model";
import { validateNoteFile } from "@/lib/validators/note.schema";
import { notesRatelimit } from "@/lib/rate-limit";
import { uploadNoteFile } from "@/lib/blob";
import { inngest, NOTE_UPLOADED_EVENT } from "@/inngest/client";
import { MAX_USER_STORAGE_BYTES } from "@/lib/constants";

const CONTENT_TYPE_BY_FILE_TYPE: Record<string, string> = {
  pdf: "application/pdf",
  txt: "text/plain",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  image: "application/octet-stream", // exact image subtype isn't load-bearing for this app's usage
};

export async function POST(request: Request) {
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
  }

  const { success } = await notesRatelimit.limit(userId);
  if (!success) {
    return NextResponse.json(
      { message: "Too many uploads. Please wait a few minutes and try again." },
      { status: 429 }
    );
  }

  const formData = await request.formData();
  const file = formData.get("file");
  if (!(file instanceof File)) {
    return NextResponse.json({ message: "No file provided." }, { status: 400 });
  }

  const validation = validateNoteFile({ name: file.name, type: file.type, size: file.size });
  if (!validation.valid) {
    return NextResponse.json({ message: validation.error }, { status: 400 });
  }

  await connectDB();

  const existing = await Note.find({ userId }).select("sizeBytes");
  const used = existing.reduce((sum, n) => sum + n.sizeBytes, 0);
  if (used + file.size > MAX_USER_STORAGE_BYTES) {
    const limitMb = Math.round(MAX_USER_STORAGE_BYTES / (1024 * 1024));
    return NextResponse.json(
      { message: `You've reached your ${limitMb}MB storage limit. Delete some files and try again.` },
      { status: 413 }
    );
  }

  const buffer = Buffer.from(await file.arrayBuffer());
  const { url } = await uploadNoteFile(
    userId,
    file.name,
    buffer,
    CONTENT_TYPE_BY_FILE_TYPE[validation.fileType]
  );

  const note = await Note.create({
    userId,
    title: file.name,
    storageKey: url,
    fileType: validation.fileType,
    sizeBytes: file.size,
    status: "processing",
  });

  try {
    await inngest.send({ name: NOTE_UPLOADED_EVENT, data: { noteId: note._id.toString() } });
  } catch {
    note.status = "failed";
    await note.save();
    return NextResponse.json(
      { message: "Failed to queue note processing. Please try uploading again." },
      { status: 500 }
    );
  }

  return NextResponse.json({ note }, { status: 201 });
}

const DEFAULT_PAGE_SIZE = 20;

export async function GET(request: Request) {
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
  }

  await connectDB();

  const { searchParams } = new URL(request.url);
  const page = Math.max(1, Number(searchParams.get("page")) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(searchParams.get("pageSize")) || DEFAULT_PAGE_SIZE));

  const notes = await Note.find({ userId })
    .select("-extractedText")
    .sort({ createdAt: -1 })
    .skip((page - 1) * pageSize)
    .limit(pageSize);

  return NextResponse.json({ notes });
}
