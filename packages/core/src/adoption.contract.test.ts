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
 *   - It needs ALL four siblings checked out beside this repo. With any of them
 *     missing, a local run skips the guard (a partial corpus cannot clear the
 *     "scanned a real corpus" floor, and one missing sibling is not a licence to
 *     declare its imports absent) and says so in the coverage test's own name.
 *   - CI opts out of that skip: set `ADOPTION_SIBLINGS_REQUIRED=1` (or `true`)
 *     in any job that checks the siblings out. Then a missing sibling FAILS the
 *     guard instead of skipping it, so a broken checkout step cannot turn the
 *     guard into permanent green. The `contracts` job in ci.yml sets it; the other
 *     cross-repo contract tests (contentHash, crosswalk, policy-spec) honour it too.
 *   - Assert the scanner actually found files and actually found `@arkwarden`
 *     specifiers before believing any count of zero.
 *   - Fail on a STALE allowlist entry too, so an entry is pruned when adoption
 *     lands rather than outliving its reason.
 */

const SIBLINGS = [
  "arkwarden-refactor",
  "arkwarden-cloud",
  "arkwarden-mcp",
  "arkwarden-proxy",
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
const SANDBOX_MOVE =
  "moved here from arkwarden-refactor; Refactor and ArkWarden Scan switch to it, deleting their copies, once a release carries it";
const PLAN_REDACT_MOVE =
  "moved here from arkwarden-refactor; Refactor and ArkWarden Scan switch to it, deleting their copies, and Blastmap's plan digest uses it, once a release carries it";
const NOT_YET_ADOPTED: readonly { module: string; reason: string }[] = [
  { module: "core/planRedact", reason: PLAN_REDACT_MOVE },
  { module: "sandbox/allowList", reason: SANDBOX_MOVE },
  { module: "sandbox/egressProxy", reason: SANDBOX_MOVE },
  { module: "sandbox/gitExec", reason: SANDBOX_MOVE },
  { module: "sandbox/home", reason: SANDBOX_MOVE },
  { module: "sandbox/host", reason: SANDBOX_MOVE },
  { module: "sandbox/network", reason: SANDBOX_MOVE },
  { module: "sandbox/runner", reason: SANDBOX_MOVE },
  { module: "sandbox/seal", reason: SANDBOX_MOVE },
  { module: "sandbox/shellEnv", reason: SANDBOX_MOVE },
  { module: "sandbox/trustedBinary", reason: SANDBOX_MOVE },
  { module: "sandbox/workspaceCredentials", reason: SANDBOX_MOVE },
];

/**
 * Matches the specifier of an `import … from`, an `export … from`, a bare
 * side-effect `import "…"`, and a dynamic `import("…")`.
 *
 * The character class MUST carry the hyphen. `@arkwarden/([a-z]+)` silently
 * skips `policy-spec` and `report-contract` — it does not error, it just reports
 * them as unadopted — and that has bitten this workspace twice.
 *
 * Quotes only, never backticks: a prose mention like ``capWire` from
 * `@arkwarden/report-contract/limits`` is a comment, not an importer, and
 * counting it would let a written promise stand in for adoption.
 */
const SPECIFIER = /(?:from|import)\s*\(?\s*["'](@arkwarden\/[a-z-]+(?:\/[^"']+)?)["']/g;

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
const workspaceRoot = fileURLToPath(new URL("../../../../", import.meta.url));

/** Every public subpath: each package's `exports` keys (a private module is not one). */
function publicModules(): string[] {
  const packagesDir = join(repoRoot, "packages");
  const found: string[] = [];
  for (const pkg of readdirSync(packagesDir)) {
    const manifestPath = join(packagesDir, pkg, "package.json");
    if (!existsSync(manifestPath)) continue;
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
      exports: Record<string, unknown>;
    };
    for (const subpath of Object.keys(manifest.exports)) {
      if (subpath === "./package.json") continue;
      found.push(`${pkg}/${subpath.slice("./".length)}`);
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
        if (!text.includes("@arkwarden/")) continue;
        for (const match of text.matchAll(SPECIFIER)) {
          const specifier = match[1]!.slice("@arkwarden/".length);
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

/** Set by a CI job that checks every sibling out: a missing one is then a failure, not a skip. */
const siblingsRequired = ["1", "true"].includes(process.env.ADOPTION_SIBLINGS_REQUIRED ?? "");
const missingSiblings = SIBLINGS.filter((name) => !presentSiblings.includes(name));

describe.skipIf(!allSiblingsPresent && !siblingsRequired)("cross-repo adoption guard", () => {
  it("has every sibling checked out", () => {
    expect(
      missingSiblings,
      `ADOPTION_SIBLINGS_REQUIRED is set but these siblings are not checked out beside this repo (${workspaceRoot}): fix the checkout step rather than unset the flag`,
    ).toEqual([]);
  });

  it("scanned a real corpus (a broken walk would report everything unadopted)", () => {
    expect(modules.length, "found no public modules under packages/*/src").toBeGreaterThan(20);
    expect(scannedFiles, "walked the siblings and found no source files").toBeGreaterThan(100);
    expect(
      importers.size,
      "found no @arkwarden specifier in any sibling — the scan, not the adoption, is broken",
    ).toBeGreaterThan(20);
  });

  it("every allowlist entry carries a reason and names a module that exists", () => {
    for (const { module, reason } of NOT_YET_ADOPTED) {
      expect(reason.trim().length, `${module} has an empty reason`).toBeGreaterThan(40);
      expect(modules, `${module} is allowlisted but no such module exists`).toContain(module);
    }
    expect(allowed.size, "duplicate allowlist entries").toBe(NOT_YET_ADOPTED.length);
  });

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

  it("every public module has an importer in a sibling checkout", () => {
    const orphans = modules.filter((m) => !adopted(m) && !allowed.has(m));
    expect(
      orphans,
      "These modules are published to every consumer and imported by none of them, which is " +
        "the failure extraction rule 3 exists to prevent — two live implementations of the " +
        "same logic, one here and one still in the product. Two honest ways out: migrate the " +
        "consumer onto the module (and delete its copy in the same change), or add a " +
        "`{ module, reason }` entry to NOT_YET_ADOPTED saying why it stays unadopted for now.",
    ).toEqual([]);
  });
});

describe("cross-repo adoption guard — coverage of the guard itself", () => {
  it(
    allSiblingsPresent
      ? `ran against all ${SIBLINGS.length} siblings: ${presentSiblings.join(", ")}`
      : `SKIPPED the adoption guard: ${missingSiblings.join(", ")} not checked out beside this repo (needs all of ${SIBLINGS.join(", ")}; set ADOPTION_SIBLINGS_REQUIRED=1 to fail instead of skip)`,
    () => {
      expect(presentSiblings.length).toBeLessThanOrEqual(SIBLINGS.length);
    },
  );
});
