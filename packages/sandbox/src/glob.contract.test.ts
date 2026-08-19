/**
 * Cross-repo glob-semantics contract (contracts/glob-semantics.json).
 *
 * The Cloud UI mirrors this dialect in its org-suppression matcher instead of
 * depending on this package (see the workspace's SHARED-PACKAGES.md for why).
 * A mirror can drift silently, and here drift means a suppression path scope
 * hides different findings in the Cloud than in the PR the engine writes. Both
 * sides therefore run the same hand-authored case set; this side asserts the
 * shipped compiler, the UI side asserts its mirror through `matchOrgPolicy`.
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

  it("matches the sibling repo's copy byte-for-byte", (ctx) => {
    // Skips when ../infraweaver-ui isn't checked out (isolated CI) — the same
    // honest-limit pattern the cloud-suppressions contract uses.
    const siblingPath = join(
      here,
      "..",
      "..",
      "..",
      "..",
      "infraweaver-ui",
      "contracts",
      "glob-semantics.json",
    );
    let sibling: string;
    try {
      sibling = readFileSync(siblingPath, "utf8");
    } catch {
      return ctx.skip();
    }
    expect(sibling).toBe(own);
  });
});
