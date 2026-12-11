import type { Citation } from "./types";

const DEFAULT_MAX_CHARS = 24000;
const OPEN = "<notes>\n";
const CLOSE = "\n</notes>";
const SEP = "\n\n";

/** Stop note content from forging the <notes> delimiter or [S#] citation ids. */
export function neutralise(s: string): string {
  return s
    .replace(/<\s*(\/?)\s*notes\s*>/gi, "[$1notes]")
    .replace(/\[S(\d+)\]/g, "(S$1)");
}

function header(c: Citation): string {
  const loc = c.locLabel ? ` — ${neutralise(c.locLabel)}` : "";
  const url = c.sourceUrl ? ` ${neutralise(c.sourceUrl)}` : "";
  return `[${c.id}] (${neutralise(c.sourceName)}${loc})${url}`;
}

export function buildContextMessage(
  citations: Citation[],
  texts: Map<string, string>,
  opts: { maxChars?: number } = {},
): string | null {
  if (citations.length === 0) return null;
  const maxChars = opts.maxChars ?? DEFAULT_MAX_CHARS;

  const blocks = citations.map((c) => {
    const head = header(c);
    const body = neutralise(texts.get(c.id) ?? c.snippet);
    return { head, body, text: `${head}\n${body}` };
  });

  const overhead = OPEN.length + CLOSE.length;
  const kept: string[] = [];
  let total = overhead;
  for (const b of blocks) {
    const add = b.text.length + (kept.length ? SEP.length : 0);
    if (total + add > maxChars) break;
    kept.push(b.text);
    total += add;
  }

  if (kept.length === 0) {
    const first = blocks[0];
    const room = Math.max(0, maxChars - overhead - first.head.length - 1 - 1);
    kept.push(`${first.head}\n${first.body.slice(0, room)}…`);
  }

  return `${OPEN}${kept.join(SEP)}${CLOSE}`;
}
