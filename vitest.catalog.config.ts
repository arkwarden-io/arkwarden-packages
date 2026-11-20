import { defineConfig } from "vitest/config";

/**
 * The catalogue liveness checks (`packages/models/src/catalog.main.test.ts`), which
 * ask models.dev, OpenRouter and OpenCode Zen whether every model id still exists.
 * Upstream drift fails them with no code change, so the default config leaves
 * `*.main.test.ts` out and `pnpm test:catalog` runs them on their own.
 */
export default defineConfig({
  test: {
    environment: "node",
    include: ["packages/*/src/**/*.main.test.ts"],
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
