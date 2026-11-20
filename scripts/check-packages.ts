/**
 * Lints every package the way a consumer will receive it: from its packed
 * tarball, after `pnpm build`.
 *
 *   - publint checks the manifest against the packed files (an `exports` target
 *     that is not in the tarball, a missing `types`, a wrong `type`).
 *   - attw (Are the Types Wrong?) resolves every entrypoint's types the way
 *     Node and bundlers will, in the tarball `pnpm pack` produces.
 *
 * THE ENTRYPOINTS are the subpaths of each manifest's `publishConfig.exports`, passed to
 * attw explicitly: its `--entrypoints` default would check only the root, which these
 * subpath-only packages do not have.
 *
 * Usage: `pnpm build && pnpm check:packages`
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const packagesDir = fileURLToPath(new URL("../packages/", import.meta.url));

/** Run a fixed command line in `cwd`. The arguments are our own file names, never input. */
function run(command: string, cwd: string, quiet = false): boolean {
  const stdio = quiet ? "ignore" : "inherit";
  return spawnSync(command, { cwd, stdio, shell: true }).status === 0;
}

let failed = 0;
for (const name of readdirSync(packagesDir).sort()) {
  const dir = join(packagesDir, name);
  const dist = join(dir, "dist");
  if (!existsSync(dist)) {
    console.error(`${name}: no dist/ — run \`pnpm build\` first`);
    failed++;
    continue;
  }
  // the published map, not dist/: a module that is built but private (an internal one) has
  // no entrypoint to check.
  const manifest = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as {
    publishConfig: { exports: Record<string, unknown> };
  };
  const entrypoints = Object.keys(manifest.publishConfig.exports)
    .filter((subpath) => subpath !== "./package.json")
    .sort();

  if (!run("pnpm exec publint --strict", dir)) failed++;

  // attw's own `--pack` runs `npm pack`, which ignores `publishConfig.exports`
  // and so would check the in-repo map, not the published one. Pack with pnpm.
  const packDir = mkdtempSync(join(tmpdir(), `check-packages-${name}-`));
  try {
    if (!run(`pnpm pack --pack-destination "${packDir}"`, dir, true)) {
      console.error(`${name}: pnpm pack failed`);
      failed++;
      continue;
    }
    const tarball = join(packDir, readdirSync(packDir)[0] ?? "");
    // attw prints a table per entrypoint; stay quiet unless one has a problem.
    const attw = `pnpm exec attw "${tarball}" --profile esm-only --entrypoints ${entrypoints.join(" ")}`;
    if (run(`${attw} --quiet`, dir)) {
      console.log(`attw: ${name} — ${entrypoints.length} entrypoints, no problems`);
    } else {
      run(attw, dir);
      failed++;
    }
  } finally {
    rmSync(packDir, { recursive: true, force: true });
  }
}

if (failed > 0) {
  console.error(`\ncheck:packages: ${failed} check(s) failed`);
  process.exit(1);
}
