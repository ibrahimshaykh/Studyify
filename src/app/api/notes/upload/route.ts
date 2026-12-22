import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { handleUpload, type HandleUploadBody } from "@vercel/blob/client";
import { connectDB } from "@/lib/db";
import { Note } from "@/models/note.model";
import { notesRatelimit } from "@/lib/rate-limit";
import { rateLimitedResponse } from "@/lib/rate-limited";
import { checkNotePathname } from "@/lib/blob-path";
import { MAX_FILE_SIZE, MAX_USER_STORAGE_BYTES } from "@/lib/constants";

const ALLOWED_CONTENT_TYPES = [
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "text/plain",
  "text/csv",
  "application/vnd.ms-excel", // browsers often send this for .csv
  "image/jpeg",
  "image/png",
  "image/webp",
];

const TOKEN_TTL_MS = 10 * 60 * 1000;

class UploadHttpError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number
  ) {
    super(message);
  }
}

/** The per-user upload limit; carries the limiter's reset (Unix ms) for the 429 body. */
class UploadRateLimitedError extends Error {
  constructor(readonly reset: number | undefined) {
    super("You've uploaded a lot of files.");
  }
}

function errorJson(code: string, message: string, status: number) {
  return NextResponse.json({ error: { code, message } }, { status });
}

/**
 * Issues Vercel Blob client-upload tokens. Everything is enforced in
 * onBeforeGenerateToken; onUploadCompleted is deliberately omitted (it never
 * fires on localhost) -- the client calls POST /api/notes after the upload.
 */
export async function POST(request: Request) {
  let body: HandleUploadBody;
  try {
    body = (await request.json()) as HandleUploadBody;
  } catch {
    return errorJson("INVALID_JSON", "Request body must be valid JSON.", 400);
  }

  try {
    const result = await handleUpload({
      body,
      request,
      onBeforeGenerateToken: async (pathname) => {
        const { userId } = await auth();
        if (!userId) throw new UploadHttpError("UNAUTHORIZED", "Unauthorized", 401);

        // Checked, not consumed: POST /api/notes consumes the one upload request per file.
        let remaining: number, reset: number;
        try {
          ({ remaining, reset } = await notesRatelimit.getRemaining(userId));
        } catch {
          throw new UploadHttpError(
            "SERVICE_UNAVAILABLE",
            "Uploads are temporarily unavailable. Please try again in a moment.",
            503,
          );
        }
        if (remaining <= 0) throw new UploadRateLimitedError(reset);

        const policy = checkNotePathname(pathname, userId);
        if ("error" in policy) {
          throw policy.error === "FORBIDDEN"
            ? new UploadHttpError("FORBIDDEN", "Invalid upload path.", 403)
            : new UploadHttpError("UNSUPPORTED_FILE", "That file type isn't supported.", 400);
        }

        await connectDB();
        const existing = await Note.find({ userId }).select("sizeBytes");
        const used = existing.reduce((sum, n) => sum + n.sizeBytes, 0);
        if (used >= MAX_USER_STORAGE_BYTES) {
          const limitMb = Math.round(MAX_USER_STORAGE_BYTES / (1024 * 1024));
          throw new UploadHttpError(
            "STORAGE_LIMIT",
            `You've reached your ${limitMb}MB storage limit. Delete some files and try again.`,
            413
          );
        }

        return {
          allowedContentTypes: ALLOWED_CONTENT_TYPES,
          maximumSizeInBytes: MAX_FILE_SIZE,
          addRandomSuffix: true,
          validUntil: Date.now() + TOKEN_TTL_MS,
          tokenPayload: JSON.stringify({ userId }),
        };
      },
    });
    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof UploadRateLimitedError) return rateLimitedResponse(err.message, err.reset);
    if (err instanceof UploadHttpError) return errorJson(err.code, err.message, err.status);
    return errorJson("UPLOAD_REJECTED", "Upload could not be authorized.", 400);
  }
}
