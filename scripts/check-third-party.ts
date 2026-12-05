/**
 * Third-party licence check for the published packages.
 *
 * These packages ship compiled first-party code only (`files`: dist/, README.md,
 * LICENSE) and declare their runtime dependencies in `dependencies`, which npm
 * installs from the registry together with each dependency's own licence text. No
 * third-party code is bundled or vendored, so there is no notices file to ship. This
 * check keeps that true and lists what consumers do receive:
 *
 *   - a package that bundles dependencies (`bundleDependencies`) fails, because it would
 *     then redistribute third-party code and need a notices file in its tarball;
 *   - every runtime dependency in the installed tree (the production closure, `@arkwarden/*`
 *     workspace packages excluded) is listed with its licence;
 *   - a licence that is neither permissive nor AGPL-compatible fails.
 *
 * Usage: `pnpm install --frozen-lockfile && pnpm check:third-party`
 */
import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

interface Manifest {
  name: string;
  version: string;
  license?: string | { type?: string };
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  bundleDependencies?: unknown;
  bundledDependencies?: unknown;
}

/** SPDX ids that are permissive or AGPL-3.0-compatible. Anything else needs a human look. */
const COMPATIBLE = new Set([
  "0BSD",
  "Apache-2.0",
  "BlueOak-1.0.0",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "CC0-1.0",
  "ISC",
  "MIT",
  "MIT-0",
  "MPL-2.0",
  "Unlicense",
  "Zlib",
  "AGPL-3.0-only",
  "AGPL-3.0-or-later",
]);

const packagesDir = fileURLToPath(new URL("../packages/", import.meta.url));

function readManifest(dir: string): Manifest {
  return JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as Manifest;
}

/** Node-style lookup from `fromDir`, which also works inside pnpm's virtual store. */
function resolveDependency(fromDir: string, name: string): string | undefined {
  let dir = realpathSync(fromDir);
  for (;;) {
    const candidate =
      basename(dir) === "node_modules" ? join(dir, name) : join(dir, "node_modules", name);
    if (existsSync(join(candidate, "package.json"))) return realpathSync(candidate);
    const parent = dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
}

function licenceOf(manifest: Manifest): string {
  const licence = manifest.license;
  if (typeof licence === "string") return licence;
  return licence?.type ?? "UNKNOWN";
}

/** Every SPDX id of at least one OR branch must be acceptable. */
function isCompatible(expression: string): boolean {
  return expression
    .replace(/[()]/g, " ")
    .split(/\s+OR\s+/)
    .some((branch) => branch.split(/\s+AND\s+/).every((id) => COMPATIBLE.has(id.trim())));
}

/** The third-party runtime closure of one package: name@version -> licence. */
function closure(packageDir: string): Map<string, string> {
  const found = new Map<string, string>();
  const seen = new Set<string>();
  const visit = (dir: string, manifest: Manifest) => {
    const wanted = { ...manifest.dependencies, ...manifest.optionalDependencies };
    for (const name of Object.keys(wanted)) {
      const depDir = resolveDependency(dir, name);
      if (!depDir) {
        if (manifest.optionalDependencies?.[name]) continue;
        throw new Error(`${manifest.name}: ${name} is not installed; run \`pnpm install\` first`);
      }
      if (seen.has(depDir)) continue;
      seen.add(depDir);
      const dep = readManifest(depDir);
      if (!name.startsWith("@arkwarden/")) found.set(`${dep.name}@${dep.version}`, licenceOf(dep));
      visit(depDir, dep);
    }
  };
  visit(packageDir, readManifest(packageDir));
  return found;
}

let failed = 0;
for (const name of readdirSync(packagesDir).sort()) {
  const dir = join(packagesDir, name);
  const manifest = readManifest(dir);
  if (manifest.bundleDependencies || manifest.bundledDependencies) {
    console.error(
      `${manifest.name}: bundles dependencies; ship a THIRD_PARTY_NOTICES.md in its tarball`,
    );
    failed++;
  }
  const deps = closure(dir);
  console.log(`${manifest.name}: ${deps.size} third-party runtime dependencies`);
  for (const [dep, licence] of [...deps].sort(([a], [b]) => a.localeCompare(b))) {
    const flag = isCompatible(licence) ? "" : "  <-- licence needs review";
    if (flag) failed++;
    console.log(`  ${dep}  ${licence}${flag}`);
  }
}

if (failed > 0) {
  console.error(`\n${failed} problem(s) found`);
  process.exit(1);
}
