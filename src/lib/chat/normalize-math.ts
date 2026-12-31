/** Fenced code blocks (closed or still streaming) and inline code spans: left exactly as written. */
const CODE = /(```[\s\S]*?(?:```|$)|`[^`\n]*`)/;

const displayBlock = (tex: string) => `\n\n$$\n${tex.trim()}\n$$\n\n`;

function normalizeProse(text: string): string {
  return (
    text
      // \[ … \]  →  display block. Markdown would otherwise eat the backslashes and show "[ … ]".
      .replace(/\\\[([\s\S]+?)\\\]/g, (_, tex: string) => displayBlock(tex))
      // \( … \)  →  $…$
      .replace(/\\\(([\s\S]+?)\\\)/g, (_, tex: string) => `$${tex.trim()}$`)
      // A line that is only $$…$$ is meant as a standalone formula; remark-math reads one-line $$…$$ as inline.
      .replace(/^[ \t]*\$\$([^\n$]+?)\$\$[ \t]*$/gm, (_, tex: string) => `\n$$\n${tex.trim()}\n$$\n`)
  );
}

/**
 * Rewrites the math delimiters models actually emit into the forms remark-math renders as intended,
 * so formulas show typeset (and standalone ones centred) instead of as LaTeX source.
 */
export function normalizeMath(markdown: string): string {
  return markdown
    .split(CODE)
    .map((part, i) => (i % 2 === 1 ? part : normalizeProse(part)))
    .join("");
}
