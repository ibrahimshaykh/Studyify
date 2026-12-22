// Usage: node --experimental-strip-types --import ./scripts/lib/register.mjs scripts/<name>.ts
import { register } from "node:module";

register("./ts-paths-hooks.mjs", import.meta.url);
