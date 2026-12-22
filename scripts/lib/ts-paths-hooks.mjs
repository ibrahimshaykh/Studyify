// Module resolve hook for running project TypeScript under `node --experimental-strip-types`:
// maps the `@/` alias to src/ and resolves extensionless relative imports to .ts/.tsx/index files,
// the way the bundler-mode tsconfig does. Also rewrites named imports from CommonJS packages whose
// exports Node's ESM interop can't detect (mongoose) into a default import. Registered by ./register.mjs.
import { existsSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const SRC = path.join(ROOT, "src");
const SUFFIXES = ["", ".ts", ".tsx", ".js", ".mjs", "/index.ts", "/index.tsx", "/index.js"];

function findFile(base) {
  for (const suffix of SUFFIXES) {
    const p = base + suffix;
    if (existsSync(p) && statSync(p).isFile()) return p;
  }
  return undefined;
}

export async function resolve(specifier, context, nextResolve) {
  let base;
  if (specifier.startsWith("@/")) {
    base = path.join(SRC, specifier.slice(2));
  } else if (/^\.\.?\//.test(specifier) && context.parentURL?.startsWith("file:")) {
    const parent = fileURLToPath(context.parentURL);
    // Only project files: packages resolve their own relative imports.
    if (!parent.includes(`${path.sep}node_modules${path.sep}`)) base = path.resolve(path.dirname(parent), specifier);
  }
  const file = base && findFile(base);
  return nextResolve(file ? pathToFileURL(file).href : specifier, context);
}

// `import { Schema, model, type X } from "mongoose"` -> `import __cjs0 from "mongoose"; const { Schema, model } = __cjs0;`
const CJS_PACKAGES = ["mongoose"];
const NAMED_IMPORT = new RegExp(
  `import\\s*\\{([^}]*)\\}\\s*from\\s*["'](${CJS_PACKAGES.join("|")})["'];?`,
  "g",
);

function rewriteCjsNamedImports(source) {
  let n = 0;
  return source.replace(NAMED_IMPORT, (_all, names, pkg) => {
    const values = names
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s && !s.startsWith("type "))
      .map((s) => s.replace(/\s+as\s+/, ": "));
    const local = `__cjs${n++}`;
    return `import ${local} from "${pkg}"; const { ${values.join(", ")} } = ${local};`;
  });
}

export async function load(url, context, nextLoad) {
  const result = await nextLoad(url, context);
  if (!url.startsWith("file:") || url.includes("/node_modules/") || !/\.tsx?$/.test(url)) return result;
  if (result.source == null) return result;
  const text = typeof result.source === "string" ? result.source : Buffer.from(result.source).toString("utf8");
  if (!CJS_PACKAGES.some((p) => text.includes(`"${p}"`) || text.includes(`'${p}'`))) return result;
  return { ...result, source: rewriteCjsNamedImports(text) };
}
