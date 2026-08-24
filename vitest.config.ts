import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const root = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig({
  resolve: {
    /**
     * Cross-package imports resolve to each package's source, so tests exercise
     * the working tree rather than a `dist/` that may not exist yet. The first
     * entry covers per-module subpaths (`@infraweaver-io/core/retry`), the
     * second the barrel.
     *
     * This is an ALIAS rather than the `@infraweaver-io/source` export condition
     * the package manifests declare. The condition is real and works for
     * bundlers and for `node --conditions=@infraweaver-io/source`, but Vitest
     * externalizes workspace-linked dependencies and hands them to Node's own
     * resolver, which never sees `resolve.conditions` — so a condition alone
     * silently falls through to `dist/` and fails before the first build.
     *
     * The character class MUST include the hyphen. It did not until
     * `policy-spec` became the first package to import a hyphenated sibling
     * (`@infraweaver-io/report-contract/enums`) — before that every
     * cross-package import happened to name a single-word package, so the gap
     * was invisible. Without it the alias does not match, the specifier falls
     * through to Node, and the test fails against a `dist/` that may not exist.
     */
    alias: [
      { find: /^@infraweaver-io\/([a-z-]+)\/(.+)$/, replacement: `${root}packages/$1/src/$2.ts` },
      { find: /^@infraweaver-io\/([a-z-]+)$/, replacement: `${root}packages/$1/src/index.ts` },
    ],
  },
  test: {
    globals: true,
    environment: "node",
    include: ["packages/*/src/**/*.test.ts"],
    exclude: ["**/node_modules/**", "**/dist/**"],
    /**
     * The default 5s is too tight for the I/O-bound cases here — `shell.test.ts`
     * and `subprocess.test.ts` spawn real processes on purpose, because their
     * failure modes (timeout, output cap, signal delivery, secret stripping)
     * only exist at the real process boundary. Under a saturated parallel run a
     * sub-second case can be starved past 5s and fail as a false "timed out".
     * A genuinely stuck test still fails, just after 30s.
     */
    testTimeout: 30_000,
    hookTimeout: 30_000,
    coverage: {
      provider: "v8",
      include: ["packages/*/src/**/*.ts"],
      exclude: ["**/*.test.ts", "**/index.ts"],
      /**
       * Ratchet, not target — set just below the measured level when introduced
       * (88.5 / 82.7 / 89.1 / 89.4 on 2026-08-18). CI runs `test:coverage`, so
       * without thresholds the coverage step can never fail; with them, an
       * untested new module fails the build instead of sliding through. Do NOT
       * lower these numbers to make a red run green — add the missing tests, or
       * bring the reasoning for a lower bar to review.
       */
      thresholds: {
        statements: 87,
        branches: 81,
        functions: 88,
        lines: 88,
      },
    },
  },
});
