import { put, del } from "@vercel/blob";
import { randomUUID } from "node:crypto";

export async function uploadNoteFile(
  userId: string,
  filename: string,
  buffer: Buffer,
  contentType: string
): Promise<{ url: string }> {
  const safeFilename = filename.replace(/[/\\]/g, "_");
  const pathname = `notes/${userId}/${randomUUID()}-${safeFilename}`;
  const blob = await put(pathname, buffer, {
    access: "public",
    contentType,
  });
  return { url: blob.url };
}

export async function deleteNoteFile(url: string): Promise<void> {
  await del(url);
}
