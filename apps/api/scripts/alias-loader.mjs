// Module resolution hook that lets `node --test` understand the tsconfig `@/…` alias.
//
// Why this exists: lib files use the `@/lib/…` alias (a repository convention
// understood by Next and tsc), but Node does not. Direct unit tests would fail
// with ERR_MODULE_NOT_FOUND. Keeping this loader in the repository makes the
// test command reproducible.
//
// Usage:
//   cd apps/api && node --test --experimental-strip-types \
//     --loader ./scripts/alias-loader.mjs lib/<name>.test.ts
//
// Test-only. It is unrelated to `next build` (Next reads tsconfig paths itself)
// and must not be imported by production code.

import { pathToFileURL } from "node:url";

// Tests always run with apps/api as the cwd, matching the tsconfig baseUrl.
const PROJECT_ROOT = pathToFileURL(`${process.cwd()}/`).href;

export function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith("@/")) {
    // '@/lib/claims' -> '<root>/lib/claims.ts'. Node requires an explicit extension.
    return nextResolve(`${PROJECT_ROOT}${specifier.slice(2)}.ts`, context);
  }
  return nextResolve(specifier, context);
}
