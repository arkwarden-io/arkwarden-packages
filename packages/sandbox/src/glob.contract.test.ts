/**
 * Glob-semantics contract (contracts/glob-semantics.json).
 *
 * The Cloud UI used to MIRROR this dialect in its org-suppression matcher,
 * because it could not depend on this package. It depends on it now —
 * `infraweaver-ui/src/domain/suppressions/suppression-match.ts` imports `isPathAllowed`
 * from `@infraweaver-io/sandbox/glob` — so there is no second implementation
 * left to drift, and nothing here to hold in step with one.
 *
 * The hand-authored case set stays, as this package's own regression set. What
 * it protects is not cosmetic: a path scope that compiled differently would hide
 * different findings in the Cloud than in the PR the engine writes. The UI runs
 * the same cases through `matchOrgPolicy` against the INSTALLED package, which
 * is a consumer's expectation of a dependency rather than a second source of
 * truth.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { isPathAllowed } from "./glob.ts";

const here = dirname(fileURLToPath(import.meta.url));
const ownPath = join(here, "..", "..", "..", "contracts", "glob-semantics.json");
const own = readFileSync(ownPath, "utf8");

interface GlobCase {
  name: string;
  glob: string;
  path: string;
  matches: boolean;
}
const { cases } = JSON.parse(own) as { cases: GlobCase[] };

describe("glob-semantics contract", () => {
  it("carries a non-empty case set", () => {
    expect(cases.length).toBeGreaterThan(0);
  });

  for (const c of cases) {
    it(c.name, () => {
      expect(isPathAllowed(c.path, [c.glob]), `${c.glob} vs ${c.path}`).toBe(c.matches);
    });
  }
});
