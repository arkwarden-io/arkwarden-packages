import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * Adoption guard — every public subpath here must have a real importer.
 *
 * Extraction rule 3 says the consumer migrates in the SAME change that deletes
 * its own copy. Four extractions shipped without one anyway (`report-contract`'s
 * `posture`, `attest`'s `contentHash`, `report-contract/controls`' assertions,
 * `report-contract/limits`' `capWire`) and sat for months, each leaving two live
 * implementations of the same logic on opposite sides of a wire. Nothing caught
 * it because no test spans two repos: this repo's suite is green with zero
 * consumers, and each consumer's suite is green against its own copy.
 *
 * So this test leaves the repo. It walks the sibling checkouts' SOURCE and
 * asserts every module a package exposes is imported by at least one of them. A
 * module with no importer is not shared code — it is a fork with extra steps,
 * and rule 2 says it should not have been extracted yet.
 *
 * It lives in `core/src` because Vitest's `include` only picks up tests inside a
 * package's own `src` — there is nowhere repo-level to put it — and `core` is
 * the package every other one already depends on.
 *
 * WHY IT IS BUILT NOT TO PASS VACUOUSLY. The `report-wire.json` fixture test it
 * replaces was useless for exactly one line, `if (present.length === 0) return;`
 * — it skipped itself into permanent green. The rules here:
 *
 *   - Skip only when NO sibling is checked out at all (isolated CI). One missing
 *     sibling is not a licence to declare its imports absent.
 *   - Trust a NEGATIVE (this module has no importer) only with every sibling
 *     present, and say so in the test's own name when it does not run.
 *   - Assert the scanner actually found files and actually found `@infraweaver-io`
 *     specifiers before believing any count of zero.
 *   - Fail on a STALE allowlist entry too, so an entry is pruned when adoption
 *     lands rather than outliving its reason.
 */

const SIBLINGS = [
  "infraweaver-action",
  "infraweaver-ui",
  "infraweaver-mcp",
  "infraweaver-proxy",
  "mutamend-action",
] as const;

/** Source roots inside a sibling. `test` and `tests` both occur; so does `spike`. */
const SOURCE_DIRS = ["src", "tests", "test", "scripts", "spike"] as const;

const SOURCE_EXTENSIONS = [".ts", ".tsx", ".mts", ".cts", ".js", ".mjs", ".cjs"];

/** Never walk into build output or an installed dependency tree. */
const SKIP_DIRS = new Set(["node_modules", "dist", "build", "coverage", ".next", ".git"]);

/**
 * A module that is deliberately not adopted, and the reason. `{ module, reason }`
 * rather than a bare string list so a reasonless entry cannot be written: the
 * next person to hit this failure has to say WHY out loud, in the diff.
 */
const NOT_YET_ADOPTED: readonly { module: string; reason: string }[] = [
  {
    module: "core/contentHash",
    reason:
      "Moved here from `attest`, where it forced four `@sigstore/*` packages into the Cloud app " +
      "for a canonicaliser that imports only `node:crypto`. The old subpath survives as a " +
      "re-export shim (`packages/attest/src/contentHash.ts`) because consumers pin `^0.1.x` and " +
      "nothing here ships as breaking, so removing it would break them on their next install. " +
      "infraweaver-ui therefore still reaches this code as `@infraweaver-io/attest/contentHash` " +
      "and the scan — which only walks siblings, not this repo's own shim — sees no direct " +
      "importer. Remove this entry, and the shim, in the change that flips the UI's two imports " +
      "(`features/api/evidence.ts`, `features/api/assessor-package.ts`) to `core`.",
  },
  {
    module: "models/monotonicQuota",
    reason:
      "Internal to `models`: the monotonic-by-source charging core that `costQuota` and " +
      "`tokenQuota` are both built on, and both of those ARE adopted. It is a public subpath " +
      "only because every package here is subpath-only and has no private-module mechanism. " +
      "Not an unadopted extraction — a shared implementation detail with two in-package callers.",
  },
];

/**
 * Matches the specifier of an `import … from`, an `export … from`, a bare
 * side-effect `import "…"`, and a dynamic `import("…")`.
 *
 * The character class MUST carry the hyphen. `@infraweaver-io/([a-z]+)` silently
 * skips `policy-spec` and `report-contract` — it does not error, it just reports
 * them as unadopted — and that has bitten this workspace twice.
 *
 * Quotes only, never backticks: a prose mention like ``capWire` from
 * `@infraweaver-io/report-contract/limits`` is a comment, not an importer, and
 * counting it would let a written promise stand in for adoption.
 */
const SPECIFIER = /(?:from|import)\s*\(?\s*["'](@infraweaver-io\/[a-z-]+(?:\/[^"']+)?)["']/g;

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
const workspaceRoot = fileURLToPath(new URL("../../../../", import.meta.url));

/** Every public subpath: `packages/<pkg>/src/<module>.ts`, tests excluded. */
function publicModules(): string[] {
  const packagesDir = join(repoRoot, "packages");
  const found: string[] = [];
  for (const pkg of readdirSync(packagesDir)) {
    const src = join(packagesDir, pkg, "src");
    if (!existsSync(src)) continue;
    for (const entry of readdirSync(src)) {
      if (!entry.endsWith(".ts") || entry.endsWith(".test.ts")) continue;
      found.push(`${pkg}/${entry.slice(0, -".ts".length)}`);
    }
  }
  return found.sort();
}

function walk(dir: string, out: string[]): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      walk(join(dir, entry.name), out);
    } else if (SOURCE_EXTENSIONS.some((ext) => entry.name.endsWith(ext))) {
      out.push(join(dir, entry.name));
    }
  }
}

const presentSiblings = SIBLINGS.filter((name) => {
  const dir = join(workspaceRoot, name);
  return existsSync(dir) && statSync(dir).isDirectory();
});

/** Scan once: specifier → the sibling files that import it. */
function scanSiblings(): { files: number; importers: Map<string, string[]> } {
  const importers = new Map<string, string[]>();
  let files = 0;
  for (const sibling of presentSiblings) {
    for (const dirName of SOURCE_DIRS) {
      const dir = join(workspaceRoot, sibling, dirName);
      if (!existsSync(dir) || !statSync(dir).isDirectory()) continue;
      const paths: string[] = [];
      walk(dir, paths);
      files += paths.length;
      for (const path of paths) {
        const text = readFileSync(path, "utf8");
        if (!text.includes("@infraweaver-io/")) continue;
        for (const match of text.matchAll(SPECIFIER)) {
          const specifier = match[1]!.slice("@infraweaver-io/".length);
          const relative = path
            .slice(join(workspaceRoot, sibling).length + 1)
            .replaceAll("\\", "/");
          const where = `${sibling}/${relative}`;
          const list = importers.get(specifier);
          if (list) list.push(where);
          else importers.set(specifier, [where]);
        }
      }
    }
  }
  return { files, importers };
}

const modules = publicModules();
const allSiblingsPresent = presentSiblings.length === SIBLINGS.length;
const { files: scannedFiles, importers } =
  presentSiblings.length > 0
    ? scanSiblings()
    : { files: 0, importers: new Map<string, string[]>() };

const adopted = (module: string) => (importers.get(module) ?? []).length > 0;
const allowed = new Map(NOT_YET_ADOPTED.map((entry) => [entry.module, entry.reason]));

describe.skipIf(presentSiblings.length === 0)("cross-repo adoption guard", () => {
  it("scanned a real corpus (a broken walk would report everything unadopted)", () => {
    expect(modules.length, "found no public modules under packages/*/src").toBeGreaterThan(20);
    expect(scannedFiles, "walked the siblings and found no source files").toBeGreaterThan(100);
    expect(
      importers.size,
      "found no @infraweaver-io specifier in any sibling — the scan, not the adoption, is broken",
    ).toBeGreaterThan(20);
  });

  it("every allowlist entry carries a reason and names a module that exists", () => {
    for (const { module, reason } of NOT_YET_ADOPTED) {
      expect(reason.trim().length, `${module} has an empty reason`).toBeGreaterThan(40);
      expect(modules, `${module} is allowlisted but no such module exists`).toContain(module);
    }
    expect(allowed.size, "duplicate allowlist entries").toBe(NOT_YET_ADOPTED.length);
  });

  // A POSITIVE finding — a module IS imported — is true whatever subset of
  // siblings is checked out, so this direction needs no full-checkout guard.
  it("no allowlist entry is stale", () => {
    const stale = NOT_YET_ADOPTED.filter(({ module }) => adopted(module)).map(
      ({ module }) => `${module} (now imported by ${importers.get(module)!.join(", ")})`,
    );
    expect(
      stale,
      "These modules are adopted now, so their allowlist entries are obsolete. Delete them — " +
        "an entry that outlives its reason is how the next real gap hides.",
    ).toEqual([]);
  });

  it(
    allSiblingsPresent
      ? "every public module has an importer in a sibling checkout"
      : `SKIPPED — only ${presentSiblings.join(", ")} checked out; a negative needs all of ${SIBLINGS.join(", ")}`,
    (ctx) => {
      if (!allSiblingsPresent) return ctx.skip();
      const orphans = modules.filter((m) => !adopted(m) && !allowed.has(m));
      expect(
        orphans,
        "These modules are published to every consumer and imported by none of them, which is " +
          "the failure extraction rule 3 exists to prevent — two live implementations of the " +
          "same logic, one here and one still in the product. Two honest ways out: migrate the " +
          "consumer onto the module (and delete its copy in the same change), or add a " +
          "`{ module, reason }` entry to NOT_YET_ADOPTED saying why it stays unadopted for now.",
      ).toEqual([]);
    },
  );
});

describe("cross-repo adoption guard — coverage of the guard itself", () => {
  it(
    presentSiblings.length === 0
      ? "skipped (no sibling checkouts beside this repo)"
      : `ran against ${presentSiblings.length}/${SIBLINGS.length} siblings: ${presentSiblings.join(", ")}`,
    () => {
      expect(presentSiblings.length).toBeLessThanOrEqual(SIBLINGS.length);
    },
  );
});
