import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const root = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig({
  resolve: {
    /**
     * Cross-package imports resolve to each package's source, so tests exercise
     * the working tree rather than a `dist/` that may not exist yet. Every
     * package is subpath-only (`@arkwarden/core/retry`), so one entry
     * covers the whole scope.
     *
     * This is an ALIAS rather than the `@arkwarden/source` export condition
     * the package manifests declare. The condition is real and works for
     * bundlers and for `node --conditions=@arkwarden/source`, but Vitest
     * externalizes workspace-linked dependencies and hands them to Node's own
     * resolver, which never sees `resolve.conditions` — so a condition alone
     * silently falls through to `dist/` and fails before the first build.
     *
     * The character class MUST include the hyphen. It did not until
     * `policy-spec` became the first package to import a hyphenated sibling
     * (`@arkwarden/report-contract/enums`) — before that every
     * cross-package import happened to name a single-word package, so the gap
     * was invisible. Without it the alias does not match, the specifier falls
     * through to Node, and the test fails against a `dist/` that may not exist.
     */
    alias: [{ find: /^@arkwarden\/([a-z-]+)\/(.+)$/, replacement: `${root}packages/$1/src/$2.ts` }],
  },
  test: {
    globals: true,
    environment: "node",
    include: ["packages/*/src/**/*.test.ts", "test/**/*.test.ts"],
    // `*.main.test.ts` asks live upstream APIs and runs on its own (`pnpm test:catalog`)
    exclude: ["**/node_modules/**", "**/dist/**", "**/*.main.test.ts"],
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
      exclude: ["**/*.test.ts"],
      /**
       * Ratchet, not target — set just below the measured level (94.8 / 90.9 / 96.7 /
       * 95.8 on 2026-11-20; it was 88.5 / 82.7 / 89.1 / 89.4 when introduced). CI runs `test:coverage`, so
       * without thresholds the coverage step can never fail; with them, an
       * untested new module fails the build instead of sliding through. Do NOT
       * lower these numbers to make a red run green — add the missing tests, or
       * bring the reasoning for a lower bar to review.
       */
      thresholds: {
        statements: 94,
        branches: 89,
        functions: 96,
        lines: 95,
        // the least covered code is the most sensitive: the subprocess wrapper and the
        // shell primitive spawn and kill real children, so a branch lost there is a
        // failure mode nobody tests. Floors just under the measured values.
        "packages/sandbox/src/subprocess.ts": { branches: 74 },
        "packages/sandbox/src/shell.ts": { branches: 73 },
        // the namespace runner, its seals and the egress proxy hold an LLM's commands in
        // customer CI. Floors just under the values measured as an unprivileged user without
        // passwordless sudo (91.5 / 88.0 / 88.5 / 87.9): as root there is no sandbox, and the
        // tests that need one fail by design.
        "packages/sandbox/src/runner.ts": { branches: 91 },
        "packages/sandbox/src/seal.ts": { branches: 87 },
        "packages/sandbox/src/network.ts": { branches: 88 },
        "packages/sandbox/src/egressProxy.ts": { branches: 87 },
      },
    },
  },
});
