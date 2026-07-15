// Find the index of the closing "}" that balances the "{" at `start`, honoring
// string contents and escaped quotes so braces inside a string value don't
// affect depth. Returns -1 if the braces never balance (truncated input).
function findBalancedEnd(s: string, start: number): number {
  let depth = 0;
  let inStr = false;
  let esc = false;

  for (let i = start; i < s.length; i++) {
    const ch = s[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === "\\") esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

// Scan a string and JSON-parse each balanced {...} block, skipping any that
// don't parse. Recovers as many question objects as possible even from a
// truncated or lightly malformed model reply.
//
// Each "{" is treated as an independent candidate start: its own local brace
// count is tracked from there. This matters because a malformed or truncated
// object (an unmatched "{" that never closes, or one that closes but whose
// contents aren't valid JSON) must not "use up" a shared depth budget for the
// rest of the string — otherwise a well-formed object nested inside it would
// never be seen at depth 0 and would be silently dropped. On failure (no
// balancing "}" found, or the balanced slice isn't valid JSON), we advance by
// a single character and keep looking for the next "{".
export function extractJsonObjects(s: string): unknown[] {
  const objs: unknown[] = [];
  let i = 0;

  while (i < s.length) {
    if (s[i] === "{") {
      const end = findBalancedEnd(s, i);
      if (end !== -1) {
        try {
          objs.push(JSON.parse(s.slice(i, end + 1)));
          i = end + 1;
          continue;
        } catch {
          // balanced but not valid JSON; skip this start and keep scanning
        }
      }
    }
    i++;
  }
  return objs;
}

// Tolerantly pull a JSON array out of a model reply (handles code fences, stray
// prose, a {"questions": [...]} wrapper, or a truncated/malformed array).
export function parseJsonArray(raw: string): unknown[] {
  if (!raw) return [];
  let s = String(raw).trim();
  s = s.replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();

  try {
    const v = JSON.parse(s);
    if (Array.isArray(v)) return v;
    if (v && typeof v === "object" && Array.isArray((v as { questions?: unknown }).questions)) {
      return (v as { questions: unknown[] }).questions;
    }
  } catch {
    // fall through to slice extraction
  }

  const start = s.indexOf("[");
  const end = s.lastIndexOf("]");
  if (start !== -1 && end > start) {
    try {
      const v = JSON.parse(s.slice(start, end + 1));
      if (Array.isArray(v)) return v;
    } catch {
      // fall through to object extraction
    }
  }

  return extractJsonObjects(s);
}
