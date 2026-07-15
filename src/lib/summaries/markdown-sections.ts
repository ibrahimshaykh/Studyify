// Strip inline Markdown (bold/italic/code/links) down to plain readable text.
export function stripInline(text: string): string {
  return text
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "") // images
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1") // links → label
    .replace(/(\*\*|__)(.*?)\1/g, "$2") // bold
    .replace(/(\*|_)(.*?)\1/g, "$2") // italic
    .replace(/`([^`]*)`/g, "$1") // inline code
    .trim();
}

function trimBlankEnds(lines: string[]): string[] {
  let start = 0;
  let end = lines.length;
  while (start < end && !lines[start].trim()) start++;
  while (end > start && !lines[end - 1].trim()) end--;
  return lines.slice(start, end);
}

export type ParsedSection = { heading: string; lines: string[] };

// Break the Markdown summary into { heading, lines[] } sections. Any content
// before the first heading is collected under "Summary".
export function parseSections(markdown = ""): ParsedSection[] {
  const sections: ParsedSection[] = [];
  let current: ParsedSection = { heading: "Summary", lines: [] };

  for (const raw of markdown.split(/\r?\n/)) {
    const line = raw.trimEnd();
    const head = line.match(/^#{1,6}\s+(.*)$/);
    if (head) {
      if (current.lines.length) sections.push(current);
      current = { heading: stripInline(head[1]), lines: [] };
      continue;
    }
    let body = line.replace(/^\s*[-*+]\s+/, "• ");
    body = stripInline(body);
    current.lines.push(body);
  }
  if (current.lines.length) sections.push(current);

  return sections
    .map((s) => ({ heading: s.heading, lines: trimBlankEnds(s.lines) }))
    .filter((s) => s.lines.length || s.heading);
}
