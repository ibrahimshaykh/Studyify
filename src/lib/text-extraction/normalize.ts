export function normalizeText(s: string): string {
  return s
    .normalize("NFC")
    .replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, "") // keep \t (0x09) and \n (0x0A)
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
