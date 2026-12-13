import { defineConfig, mergeConfig } from "vitest/config";
import base from "./vitest.config.ts";

/**
 * Vitest config used ONLY by Stryker mutation runs (`pnpm test:mutation`, see
 * stryker.config.json). It is `vitest.config.ts` with one change, so the
 * `resolve.alias` that maps `@arkwarden/<pkg>/<module>` to source, the
 * include/exclude lists and the generous timeouts for the real-subprocess
 * suites all carry over unchanged. Coverage settings carry over too but are
 * inert: Stryker never turns coverage on and does its own instrumentation.
 *
 * `reporters` is pinned because Vitest adds its `github-actions` reporter
 * whenever GITHUB_ACTIONS=true, and Stryker starts one Vitest run per mutant.
 * That reporter appends a report to $GITHUB_STEP_SUMMARY on every run and
 * prints an `::error` annotation for every failing test, and a failing test is
 * exactly what a killed mutant looks like: thousands of them push the summary
 * past GitHub's 1 MiB limit and read as real failures.
 *
 * Two constraints from the runner, both already true of this suite:
 *   - Stryker runs Vitest in worker threads, where `process.chdir()` throws. A
 *     test that needs a working directory passes it in (`cwd`) instead.
 *   - Stryker refuses to start from a red baseline, so every test included
 *     here must pass in its sandbox copy of the repository.
 */
export default mergeConfig(
  base,
  defineConfig({
    test: {
      reporters: ["default"],
    },
  }),
);
