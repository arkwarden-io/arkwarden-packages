/**
 * The path handling that sits around the glob compiler, written once.
 *
 * `globToRegex` has one definition and is embedded in the standalone write gate. Around it
 * three things were written more than once, and each finding against the gate (a difference
 * between the copies, or a mistake they shared) had to be fixed in every copy:
 *
 * - normalising a path before it meets a glob ({@link normalizeRelativePath}),
 * - matching a deny list in both cases ({@link denyMatchesGlob}),
 * - resolving the deepest ancestor that exists through symlinks ({@link realpathDeepest}).
 *
 * `glob.ts` and `pathSafety.ts` import these. `writeGateSource.ts` embeds them with
 * `Function.prototype.toString`, exactly as it embeds `globToRegex`.
 *
 * EMBEDDED, SO SELF-CONTAINED. Each function is a named declaration that reads nothing from
 * the module around it. What it needs is a parameter instead of an import (the glob compiler
 * as `toRegex`, the file system as `ops`), because a bundler is free to rename an imported
 * binding and the embedded text would then name something the gate does not define.
 */

/**
 * Windows separators to `/`, then empty and `.` segments dropped and `..` folded
 * (`modules/../prod/main.tf` and `modules//../prod/main.tf` are both `prod/main.tf`), so
 * a path cannot dodge a deny glob by spelling its directory the long way round.
 *
 * Returns null when a `..` has nothing left to climb out of (`../x`, `a/../../x`, and
 * `/../x` at the root of an absolute path): the path escapes its root, so it names
 * nothing a repo-relative glob could describe and matches no glob at all. A `..` never
 * pops the root or an empty segment, which would turn an escape into an in-tree path.
 * An absolute path keeps its leading `/`, so it never matches a relative glob either.
 */
export function normalizeRelativePath(path: string): string | null {
  const slashed = path.replace(/\\/g, "/");
  const out: string[] = [];
  for (const part of slashed.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      if (out.length === 0) return null;
      out.pop();
    } else {
      out.push(part);
    }
  }
  const joined = out.join("/");
  const trailing = joined !== "" && slashed.endsWith("/") ? "/" : "";
  return (slashed.startsWith("/") ? "/" : "") + joined + trailing;
}

/**
 * Whether `path` matches any of `globs`, exactly. `toRegex` is the glob compiler
 * (`globToRegex`), passed in so that this function stays self-contained.
 */
export function matchesAnyGlob(
  path: string,
  globs: readonly string[],
  toRegex: (glob: string) => RegExp,
): boolean {
  if (!Array.isArray(globs)) return false;
  return globs.some((g) => toRegex(g).test(path));
}

/**
 * Deny-list membership: an exact match, or a match in lower case. macOS and Windows resolve
 * `PROD/main.tf` and `prod/main.tf` to the same file, so a case variant must not slip past a
 * protected-paths list. An allow list stays case-sensitive, where failing closed on a case
 * difference is an inconvenience rather than a hole.
 */
export function denyMatchesGlob(
  path: string,
  globs: readonly string[],
  toRegex: (glob: string) => RegExp,
): boolean {
  if (!Array.isArray(globs)) return false;
  if (globs.some((g) => toRegex(g).test(path))) return true;
  const lower = path.toLowerCase();
  return globs.some((g) => toRegex(String(g).toLowerCase()).test(lower));
}

/** What {@link realpathDeepest} needs from the file system and `node:path`. */
export interface RealpathOps {
  resolve(path: string): string;
  dirname(path: string): string;
  basename(path: string): string;
  join(...parts: string[]): string;
  /** The NATIVE `realpath` (`realpathSync.native`). */
  realpathNative(path: string): string;
  /** `lstatSync`: throws when nothing is there. */
  lstat(path: string): unknown;
}

/**
 * Resolve symlinks for as much of `target` as actually exists on disk, then re-append the
 * tail that does not exist yet.
 *
 * A path that is about to be written legitimately names a file that has not been created,
 * and `realpath` throws on it, but every ANCESTOR can still be a symlink, and so can the
 * final component when the file already exists. Resolving the deepest existing prefix
 * covers both: what does not exist cannot be a link, and everything that does is followed.
 *
 * Returns null when a component EXISTS but cannot be resolved: a symlink whose target is
 * absent (a dangling link, where a write would create the target wherever it points), a
 * link loop, or a directory that cannot be searched. `realpath` throws for those exactly as
 * it does for a component that is not there yet, so without the `lstat` probe a dangling
 * link committed by a pull request would resolve to its own in-workspace path and pass the
 * confinement check.
 *
 * The NATIVE `realpath`: the JavaScript one only follows symlinks, and on Windows it leaves
 * an 8.3 short name (`PRODUC~1`) and the caller's letter case as typed, so `PRODUC~1/main.tf`
 * would reach the globs as a path no protected glob names while the write lands in
 * `production/`. Every existence probe of the walk goes through the one `realpathNative`, so
 * the ENOENT fallback sees the same resolver.
 *
 * Falls back to the resolved input when nothing resolves (a wholly imaginary path, or the
 * root reached with nothing existing), which keeps a lexical containment check meaningful.
 */
export function realpathDeepest(target: string, ops: RealpathOps): string | null {
  const start = ops.resolve(target);
  let current = start;
  const tail: string[] = [];
  for (;;) {
    try {
      const real = ops.realpathNative(current);
      return tail.length === 0 ? real : ops.join(real, ...tail);
    } catch {
      try {
        ops.lstat(current);
        return null;
      } catch {
        // nothing is there at all: an ordinary not-yet-created tail
      }
      const parent = ops.dirname(current);
      if (parent === current) return start;
      tail.unshift(ops.basename(current));
      current = parent;
    }
  }
}
