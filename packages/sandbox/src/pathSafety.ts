import { lstatSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { type RealpathOps, realpathDeepest as sharedRealpathDeepest } from "./pathMatch.ts";

/** C0 and C1 controls, DEL and the Unicode line separators: no real file name needs one. */
function hasControlCharacter(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || (code >= 0x7f && code <= 0x9f) || code === 0x2028 || code === 0x2029)
      return true;
  }
  return false;
}

/**
 * The deepest-existing-ancestor resolution, shared with the write gate (`pathMatch.ts`):
 * output paths (SARIF, evidence, OSCAL, cost) legitimately name a file that has not been
 * created, but every ancestor can still be a symlink. Null when a component exists and
 * cannot be resolved (a dangling link, a loop, an unsearchable directory).
 */
const REALPATH_OPS: RealpathOps = {
  resolve,
  dirname,
  basename,
  join,
  realpathNative: realpathSync.native,
  lstat: lstatSync,
};

function realpathDeepest(target: string): string | null {
  return sharedRealpathDeepest(target, REALPATH_OPS);
}

/**
 * Resolve an agent-supplied path against `cwd` and confine it to that workspace.
 *
 * Returns the absolute path when it stays inside `cwd`; throws otherwise. Blocks
 * `..` traversal, absolute paths pointing outside `cwd` (including a different
 * drive on Windows, where `relative` returns an absolute path), AND paths that
 * leave the workspace by way of a symlink.
 *
 * Infraweaver treats the agent as semi-trusted (attacker-controlled PR content can
 * prompt-inject it), so any tool that reads or writes a file path the agent
 * controls — read_findings, terraform_emit_sarif, terraform_module_interface —
 * must confine that path to the workspace. Without it the agent has an arbitrary
 * file read (findings) or write (SARIF) primitive on the runner.
 *
 * SYMLINKS ARE PART OF THE THREAT MODEL, not an edge case: the workspace IS the
 * pull request's checkout, so its entire contents — including any symlink — are
 * written by whoever opened the PR. A lexical check alone (`resolve` + `relative`)
 * accepts `feeds/secret.json` when `feeds` is a symlink the PR author committed
 * pointing at the runner's filesystem, which hands back exactly the arbitrary
 * read/write primitive the guard exists to prevent. Both sides are resolved
 * because `cwd` itself is often reached through a link (macOS `/var` →
 * `/private/var`, a symlinked runner work dir), and comparing a resolved target
 * against an unresolved base would then reject legitimate in-workspace paths.
 * `src/mcp/upload.ts` and `src/agents/writeGateSource.ts` already guard this way.
 *
 * The trade-off is deliberate: a symlink pointing OUT of the workspace is now
 * refused even when it was innocent (a module dir linked to a shared cache).
 * That direction is indistinguishable from the attack, so it fails closed.
 */
export function resolveWithinCwd(cwd: string, userPath: string): string {
  const base = resolve(cwd);
  const target = resolve(base, userPath);
  if (hasControlCharacter(userPath)) {
    throw new Error(
      `path ${JSON.stringify(userPath)} contains a control character; use a plain file name.`,
    );
  }
  const realBase = realpathDeepest(base);
  const realTarget = realpathDeepest(target);
  if (realBase === null || realTarget === null) {
    throw new Error(
      `path '${userPath}' passes through a symlink that cannot be resolved; only paths inside the working directory are allowed.`,
    );
  }
  const rel = relative(realBase, realTarget);
  // rel === "" means target IS the workspace root; a child path is neither ".."
  // itself, nor under "../", nor absolute (a name that merely starts with two dots,
  // like "..foo", is a legitimate in-workspace entry). Anything else escaped.
  if (rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel))) {
    // the lexical path is returned, not the resolved one: it is what the operator
    // asked for and what every log line and error message quotes back. Writing to
    // it traverses the same links that were just proven to stay inside.
    return target;
  }
  throw new Error(
    `path '${userPath}' escapes the workspace; only paths inside the working directory are allowed.`,
  );
}
