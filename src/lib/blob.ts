import { del } from "@vercel/blob";

export async function deleteNoteFile(url: string): Promise<void> {
  await del(url);
}
