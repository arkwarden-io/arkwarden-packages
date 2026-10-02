/**
 * Lints every package the way a consumer will receive it: from its packed
 * tarball, after `pnpm build`.
 *
 *   - publint checks the manifest against the packed files (an `exports` target
 *     that is not in the tarball, a missing `types`, a wrong `type`).
 *   - attw (Are the Types Wrong?) resolves every entrypoint's types the way
 *     Node and bundlers will, in the tarball `pnpm pack` produces.
 *
 * WHY THE ENTRYPOINTS ARE LISTED BY HAND. Every package is subpath-only through
 * one `"./*"` export, and attw does not expand a wildcard — it reports
 * `(wildcard)` and checks nothing. So each built `dist/<name>.js` is passed as
 * `./<name>` explicitly.
 *
 * Usage: `pnpm build && pnpm check:packages`
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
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
  const entrypoints = readdirSync(dist)
    .filter((file) => file.endsWith(".js"))
    .map((file) => `./${file.slice(0, -".js".length)}`)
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
