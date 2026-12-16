import { randomBytes } from "node:crypto";
import {
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  lstatSync,
  openSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeSync,
} from "node:fs";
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
 * Returns the RESOLVED REAL path (every symlink followed, a not-yet-existing tail
 * re-appended) when it stays inside `cwd`; throws otherwise. Blocks
 * `..` traversal, absolute paths pointing outside `cwd` (including a different
 * drive on Windows, where `relative` returns an absolute path), AND paths that
 * leave the workspace by way of a symlink.
 *
 * ArkWarden treats the agent as semi-trusted (attacker-controlled PR content can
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
 *
 * WHY THE REAL PATH. The lexical path would leave a check/use race: a process that can
 * write the workspace at the same time can swap a directory component for a symlink
 * between this check and the caller's open, and the open would follow the new link. The
 * real path names no link at the moment of the check, so a later swap must replace a real
 * directory rather than retarget a link the attacker already owns. That narrows the race
 * without closing it: open the result with {@link openWithinCwd}, or write it with
 * {@link writeFileWithinCwd}, which refuse a final-component symlink and re-check the
 * directory afterwards. Quote the caller's own `userPath` in messages, not this value.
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
    return realTarget;
  }
  throw new Error(
    `path '${userPath}' escapes the workspace; only paths inside the working directory are allowed.`,
  );
}

/** `O_NOFOLLOW` where the platform has it; Windows does not, and `constants` lacks it there. */
const O_NOFOLLOW: number = constants.O_NOFOLLOW ?? 0;

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** `O_NONBLOCK` where the platform has it: opening a FIFO without it blocks the process for ever. */
const O_NONBLOCK: number = constants.O_NONBLOCK ?? 0;

/**
 * Throws when the last component of `userPath`, as written, is itself a symlink. The real
 * path from {@link resolveWithinCwd} cannot show this: it has already followed the link, so
 * an `lstat` of it sees the link's target. The lexical path is `lstat`ed instead, which
 * follows the directories on the way but not the final entry. A name that does not exist
 * yet is fine.
 */
function assertNotSymlink(cwd: string, userPath: string): void {
  let entry: ReturnType<typeof lstatSync>;
  try {
    entry = lstatSync(resolve(cwd, userPath));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return;
    throw err;
  }
  if (entry.isSymbolicLink()) {
    throw new Error(`path '${userPath}' is a symlink; refusing to follow it.`);
  }
}

/** Throws unless `dir` (a real path) still resolves to itself: no component became a link. */
function assertDirectoryUnchanged(dir: string, userPath: string): void {
  let now: string | null;
  try {
    now = realpathSync.native(dir);
  } catch {
    now = null;
  }
  if (now !== dir) {
    throw new Error(
      `path '${userPath}' changed while it was in use (a directory was replaced); refusing it.`,
    );
  }
}

/**
 * Open an existing file inside `cwd` for reading and return its descriptor; the caller
 * closes it. The path is confined by {@link resolveWithinCwd} and opened by its real path
 * with `O_NOFOLLOW`. A final component that is already a symlink is refused up front (the
 * real path has followed it, so it is the lexical path that is checked), and one swapped in
 * after the check fails the open instead of being followed. Windows has no `O_NOFOLLOW`, so there an `lstat` probe
 * refuses a link just before the open. The descriptor must be a regular file, and its
 * directory must still resolve to the same real path once it is open.
 *
 * The workspace can hold a FIFO (or a device) planted by whoever wrote it, and `openSync` on a
 * FIFO with no writer blocks the whole event loop, timeouts included. So `lstat` refuses
 * anything but a regular file BEFORE the open, and the open itself is `O_NONBLOCK`, which
 * covers a FIFO swapped in between the two; the `fstat` afterwards is the final word.
 */
export function openWithinCwd(cwd: string, userPath: string): number {
  const real = resolveWithinCwd(cwd, userPath);
  assertNotSymlink(cwd, userPath);
  const entry = lstatSync(real);
  if (!entry.isFile()) throw new Error(`path '${userPath}' is not a regular file.`);
  const fd = openSync(real, constants.O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
  try {
    if (!fstatSync(fd).isFile()) throw new Error(`path '${userPath}' is not a regular file.`);
    assertDirectoryUnchanged(dirname(real), userPath);
    return fd;
  } catch (err) {
    closeSync(fd);
    throw err;
  }
}

/**
 * Write `data` to a file inside `cwd`, replacing any existing file atomically, and return
 * the real path written. The path is confined by {@link resolveWithinCwd}, and a final
 * component that is a symlink, to a file inside the workspace or out of it, is refused
 * rather than followed or replaced. The bytes go to
 * a new temporary file in the verified real directory, created exclusively
 * (`O_CREAT | O_EXCL | O_NOFOLLOW`, mode 0600 unless `mode` says otherwise), flushed, and
 * renamed over the target. A link planted at the target after the check is replaced by the
 * rename instead of being written through, and an exclusive create never follows a planted
 * name; one that was already there is refused up front, because the real path has followed it
 * and the rename would otherwise overwrite the file it points at. The directory must
 * still resolve to the same real path before and after the rename; when a component was
 * swapped for a link in between, the call throws.
 *
 * Nothing is unlinked once a swap is seen. A path that names the file now resolves through the
 * link, so removing it by path would delete `<link target>/<name>`, a file outside the
 * workspace, which is worse than the race being reported. Node has no `unlinkat` on a
 * verified directory descriptor, so the file (or, before the rename, the temporary file) is left
 * where it was written and the error says so.
 *
 * The directory must already exist: creating it here would follow whatever links a
 * concurrent writer put in its way. Node has no `openat`, so the directory cannot be held
 * by descriptor; the re-check is what catches a swapped component.
 */
export function writeFileWithinCwd(
  cwd: string,
  userPath: string,
  data: string | Uint8Array,
  options?: { mode?: number },
): string {
  const real = resolveWithinCwd(cwd, userPath);
  if (real === resolveWithinCwd(cwd, ".")) {
    throw new Error(`path '${userPath}' is the workspace itself, not a file.`);
  }
  assertNotSymlink(cwd, userPath);
  const dir = dirname(real);
  const temp = join(dir, `.${basename(real)}.${randomBytes(6).toString("hex")}.tmp`);
  const fd = openSync(
    temp,
    constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | O_NOFOLLOW,
    options?.mode ?? 0o600,
  );
  let renamed = false;
  let swapped = false;
  try {
    try {
      const bytes = typeof data === "string" ? Buffer.from(data, "utf8") : data;
      let offset = 0;
      while (offset < bytes.length) offset += writeSync(fd, bytes, offset);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    try {
      assertDirectoryUnchanged(dir, userPath);
    } catch (err) {
      // the temporary file is not unlinked by path either: see above
      swapped = true;
      throw new Error(`${errorText(err)} The temporary file ${basename(temp)} was left in place.`);
    }
    renameSync(temp, real);
    renamed = true;
    try {
      assertDirectoryUnchanged(dir, userPath);
    } catch (err) {
      throw new Error(`${errorText(err)} The file was written and left in place; check it.`);
    }
    return real;
  } finally {
    if (!renamed && !swapped) {
      try {
        unlinkSync(temp);
      } catch {
        // never created, or already gone
      }
    }
  }
}
