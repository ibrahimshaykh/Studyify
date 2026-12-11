import { validateNoteFile, type NoteFileType } from "@/lib/validators/note.schema";

export const BLOB_HOST_SUFFIX = ".blob.vercel-storage.com";

/** True for https URLs on the Vercel Blob store domain. */
export function isBlobStoreUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === "https:" && u.hostname.toLowerCase().endsWith(BLOB_HOST_SUFFIX);
  } catch {
    return false;
  }
}

/**
 * Shared policy for client-chosen blob pathnames: `notes/<userId>/<one segment>`
 * with no traversal/encoding tricks and a supported extension.
 * Returns the extension-derived fileType, or null if the pathname is rejected.
 */
export function checkNotePathname(
  pathname: string,
  userId: string
): { fileType: NoteFileType } | { error: "FORBIDDEN" | "UNSUPPORTED_FILE" } {
  const prefix = `notes/${userId}/`;
  if (!pathname.startsWith(prefix)) return { error: "FORBIDDEN" };
  const rest = pathname.slice(prefix.length);
  // eslint-disable-next-line no-control-regex
  if (!rest || rest.includes("/") || rest.includes("..") || rest.includes("%") || rest.includes("\\") || /[\u0000-\u001f\u007f]/.test(rest)) {
    return { error: "FORBIDDEN" };
  }
  const v = validateNoteFile({ name: rest, type: "", size: 1 });
  if (!v.valid) return { error: "UNSUPPORTED_FILE" };
  return { fileType: v.fileType };
}
