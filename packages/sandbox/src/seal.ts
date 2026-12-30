/**
 * What the sandbox makes read-only for a sandboxed command, and how it keeps those paths from
 * being swapped out.
 *
 * The command runs in its own mount namespace, so a read-only bind there is invisible to the
 * host: the host process, whatever it supervises and the next CI step still write the real
 * files. What it stops is the sandboxed command rewriting something that a more privileged
 * process runs or reads afterwards:
 *
 *   - the host's own scripts and policy files in the run's temp dir, which a supervising
 *     process executes with its full, secret-bearing environment (the host names them:
 *     `SandboxHost.sealedPaths` in `host.ts`);
 *   - `.git` and the package-manager shim directory;
 *   - any directory on PATH that the sandboxed user can write, because the host's own
 *     unsandboxed spawns find `git`, `sudo` and the rest there, and every PATH entry under
 *     the run's temp dir;
 *   - the host's own install root (a CI action checkout and its node_modules), whose code
 *     later node invocations run outside the sandbox.
 *
 * A bind on the leaf is not enough. `rename(2)` fails only on a path that IS a mount
 * point, so a command that owns an ancestor directory could move it aside, rebuild it and
 * plant its own copy of the asset where the trusted process reads it: a directory rename is
 * a file system operation, not a mount operation, and it shows on the host. Every ancestor
 * of a sealed path is therefore bound onto itself, recursively (so mounts already made
 * below it survive), which makes it a mount point that cannot be renamed and stays writable.
 *
 * No product constant: which files of the temp dir are the host's, and which must be hidden
 * rather than sealed, are the host's to say (`sealedPaths`, `hiddenPaths`).
 */

import { randomBytes } from "node:crypto";
import {
  closeSync,
  constants,
  fchmodSync,
  fstatSync,
  ftruncateSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import {
  basename,
  dirname,
  extname,
  isAbsolute,
  join,
  normalize,
  relative,
  resolve,
  sep,
} from "node:path";
import { isRootControlled } from "./trustedBinary.ts";

/** wrap `s` as a single-quoted shell token (`'` → `'\''`). */
export function shSingleQuote(s: string): string {
  return `'${s.replace(/'/g, "'\\''")}'`;
}

/** Root-side commands covering each of `dirs` that exists with an empty tmpfs; the launch fails
 *  when one cannot be covered. */
export function hideCommands(dirs: readonly string[], mount: string): string {
  const m = shSingleQuote(mount);
  return dirs
    .filter((dir) => isAbsolute(dir))
    .map((dir) => {
      const q = shSingleQuote(dir);
      const message = shSingleQuote(
        `the sandbox could not hide ${dir}, so the shell was not started`,
      );
      return `[ ! -d ${q} ] || ${m} -t tmpfs tmpfs ${q} 2>/dev/null || { echo ${message} >&2; exit ${SEAL_FAILED_STATUS}; };`;
    })
    .join(" ");
}

/**
 * Create the host's own files directly under `tempDir` (`names`) as empty regular files,
 * before ANY sandboxed command has run.
 *
 * A seal covers only what exists when a launch starts, and a sandboxed command may start
 * before the host writes its scripts. With the names in place first, every launch from the
 * very first one holds them read-only (a path that is a mount point cannot be unlinked,
 * renamed or swapped for a link from inside), and the host later fills them IN PLACE
 * (`writeHarnessFile`). Never replaces anything:
 * a name that already exists must be a plain, singly linked regular file or this throws.
 */
export function prepareHarnessSeal(tempDir: string, names: readonly string[]): void {
  for (const name of names) {
    const path = join(tempDir, name);
    try {
      writeFileSync(path, "", { flag: "wx", mode: 0o700 });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
    }
    const info = lstatSync(path);
    if (!info.isFile()) throw new Error(`${path} is not a regular file; refusing to use it`);
    if (info.nlink > 1) throw new Error(`${path} has more than one link; refusing to use it`);
  }
}

/**
 * Write an executable host asset (a hook script, a gate, a settings file) that a supervising
 * process will run with the run's secrets. The temp dir is writable by every earlier
 * sandboxed command, so the file is not written by name alone: it is opened without
 * following a link (a planted symlink fails the open), checked through the descriptor to be
 * a regular file with a single link (a hardlink shares an inode with a path the shell can
 * still write) and only then truncated, so the check precedes any change to the inode. An
 * existing file is rewritten in place, which keeps the read-only mount a sandbox holds on
 * it; a missing one is created exclusively. `mode` is applied to the descriptor, since
 * `open` leaves the mode of an existing file alone.
 *
 * `O_NOFOLLOW` guards only the last path component. When `root` names a directory the
 * shell can write to (the workspace), a parent of `path` may have been swapped for a link
 * that leaves it, so the write is also confined there: the parent must resolve inside
 * `root` before the open, and the opened descriptor must be a file inside it before
 * anything is truncated (see `assertFdWithin`). Anything else throws.
 */
export function writeHarnessFile(path: string, content: string, mode: number, root?: string): void {
  const noFollow = constants.O_NOFOLLOW;
  const realRoot = root === undefined ? null : realpathSync.native(root);
  // O_NONBLOCK: a FIFO planted at the name would otherwise block this open (and the whole event
  // loop) until a reader appears; with it the open fails (ENXIO) or the fstat below refuses it.
  // A regular file ignores the flag.
  // open through the resolved parent, so a link in it is followed at most once, now
  const target = realRoot === null ? path : join(realDirWithin(realRoot, path), basename(path));
  let fd: number;
  let created = false;
  try {
    fd = openSync(target, constants.O_WRONLY | constants.O_NONBLOCK | noFollow);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
    fd = openSync(
      target,
      constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NONBLOCK | noFollow,
      mode,
    );
    created = true;
  }
  try {
    if (realRoot !== null) assertFdWithin(fd, realRoot, path, created);
    const info = fstatSync(fd);
    if (!info.isFile()) throw new Error(`${path} is not a regular file; refusing to write it`);
    if (info.nlink > 1) {
      throw new Error(`${path} has more than one link; refusing to write it`);
    }
    ftruncateSync(fd, 0);
    fchmodSync(fd, mode);
    writeFileSync(fd, content);
  } finally {
    closeSync(fd);
  }
}

/** True when `path` is `root` or lies below it; both already resolved. */
function isWithin(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

/** The resolved parent directory of `path`, which must exist and lie inside `realRoot`. */
function realDirWithin(realRoot: string, path: string): string {
  const dir = realpathSync.native(dirname(path));
  if (!isWithin(realRoot, dir)) {
    throw new Error(`${path} resolves outside the workspace; refusing to write it`);
  }
  return dir;
}

/**
 * Confirm the opened descriptor is a file inside `realRoot`, closing the window between
 * resolving the parent and opening the file (the shell can swap a parent for a link in
 * it). On Linux the kernel names the file behind the descriptor; elsewhere the descriptor
 * must be the very inode the resolved parent holds under that name. A file this call
 * created in the wrong place is removed again.
 */
function assertFdWithin(fd: number, realRoot: string, path: string, created: boolean): void {
  const info = fstatSync(fd);
  let actual: string | null = null;
  try {
    actual = readlinkSync(`/proc/self/fd/${fd}`);
  } catch {
    // no /proc here: fall back to comparing inodes
  }
  let inside: boolean;
  if (actual !== null) {
    inside = isWithin(realRoot, actual);
  } else {
    try {
      const held = lstatSync(join(realDirWithin(realRoot, path), basename(path)));
      inside = held.dev === info.dev && held.ino === info.ino;
    } catch {
      inside = false;
    }
  }
  if (inside) return;
  if (created && actual !== null) {
    try {
      const there = lstatSync(actual);
      if (there.dev === info.dev && there.ino === info.ino) unlinkSync(actual);
    } catch {
      // already gone
    }
  }
  throw new Error(`${path} resolves outside the workspace; refusing to write it`);
}

/**
 * Create `dir` and any missing parents like `mkdir -p`, but never through a link that
 * leaves `root`: each existing component must resolve inside it, and a missing one is
 * created with a plain `mkdir` (which never follows a link at its own name).
 */
export function mkdirWithin(root: string, dir: string): void {
  const realRoot = realpathSync.native(root);
  // `dir` may name the tree by the root as given or by its resolved path (the root can itself
  // be reached through a link, as a runner workspace under a linked parent is); the root is
  // trusted, so only a link planted INSIDE it is refused, by the per-component check below
  const leavesRoot = (r: string): boolean =>
    r === ".." || r.startsWith(`..${sep}`) || isAbsolute(r);
  let rel = relative(resolve(root), resolve(dir));
  if (leavesRoot(rel)) rel = relative(realRoot, resolve(dir));
  if (leavesRoot(rel)) {
    throw new Error(`${dir} is outside the workspace; refusing to create it`);
  }
  let current = realRoot;
  for (const part of rel.split(sep).filter(Boolean)) {
    const next = join(current, part);
    try {
      mkdirSync(next);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
    }
    current = realpathSync.native(next);
    if (!isWithin(realRoot, current)) {
      throw new Error(`${dir} resolves outside the workspace; refusing to create it`);
    }
  }
}

/**
 * Write one host output (a diff, a thread dump, a log) into a directory the sandboxed
 * shell can write to, and return the path actually written. The host runs outside the
 * sandbox's mounts as the same user, so a plain `writeFileSync` to a predictable name
 * follows a link the shell planted there and overwrites whatever it points at (a harness
 * script, for one). The file is created exclusively and without following a link
 * (`O_EXCL` fails on any existing entry, a dangling or live symlink included), so nothing
 * that already exists is ever written through. When the preferred name is taken, as it is
 * after a repeated call or when something was planted there, a random suffix is added and
 * the caller reports the returned path.
 */
export function writeToolOutputFile(dir: string, name: string, content: string): string {
  const flags = constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW;
  const ext = extname(name);
  const stem = name.slice(0, name.length - ext.length);
  for (let attempt = 0; attempt < 8; attempt++) {
    const path = join(
      dir,
      attempt === 0 ? name : `${stem}-${randomBytes(6).toString("hex")}${ext}`,
    );
    let fd: number;
    try {
      fd = openSync(path, flags, 0o644);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === "EEXIST" || code === "ELOOP") continue;
      throw err;
    }
    try {
      writeFileSync(fd, content);
    } finally {
      closeSync(fd);
    }
    return path;
  }
  throw new Error(`could not create a new file for ${name} in ${dir}; refusing to reuse one`);
}

/**
 * The PATH directories strictly inside `tempDir`, which `writablePathDirs` leaves alone as
 * the agent's workspace. The shim directories there (the package-manager shims and anything
 * else a setup step puts on PATH) hold what the unsandboxed spawns run, so they are sealed.
 * One that does not exist yet is created first: left missing, the shell could create it and
 * plant programs there for the next spawn that finds it on PATH. Throws when one cannot be
 * created or is not a directory.
 */
export function tempDirPathEntries(
  pathValue: string | undefined,
  tempDir: string,
  probe: { realpath?: (path: string) => string } = {},
): string[] {
  const realpath = probe.realpath ?? ((path: string) => realpathSync(path));
  const base = safeRealpath(tempDir, realpath);
  const out = new Set<string>();
  for (const raw of (pathValue ?? "").split(":")) {
    if (!raw || !isAbsolute(raw)) continue;
    const entry = normalize(raw);
    let real: string;
    try {
      real = realpath(entry);
    } catch {
      // not there yet: it is ours to create when it names a place under the temp dir
      if (!within(entry, tempDir) && !within(entry, base)) continue;
      mkdirSync(entry, { recursive: true });
      real = realpath(entry);
    }
    if (real === base || !within(real, base)) continue;
    if (!statSync(real).isDirectory()) {
      throw new Error(`PATH entry ${entry} under the temp dir is not a directory`);
    }
    out.add(real);
  }
  return [...out];
}

/**
 * The host's own root: `GITHUB_ACTION_PATH`, and the package root above the entry module
 * (the nearest directory with a `package.json`, else the entry's directory), which holds
 * `src`, `dist` and `node_modules`. The hook scripts and later node invocations run code
 * from there outside the sandbox. A root that is, holds or sits inside one of
 * `workspaces` is skipped: the checkout and the temp dir are the agent's to write (this is
 * the case for a local `uses: ./` action, which runs from the workspace).
 */
export function actionRootDirs(
  actionPath: string | undefined,
  entryModule: string | undefined,
  workspaces: readonly string[],
  probe: { realpath?: (path: string) => string; hasPackageJson?: (dir: string) => boolean } = {},
): string[] {
  const realpath = probe.realpath ?? ((path: string) => realpathSync(path));
  const hasPackageJson =
    probe.hasPackageJson ??
    ((dir: string) => {
      try {
        return statSync(join(dir, "package.json")).isFile();
      } catch {
        return false;
      }
    });
  const roots = workspaces.filter(Boolean).map((root) => safeRealpath(root, realpath));
  const candidates: string[] = [];
  if (actionPath && isAbsolute(actionPath)) candidates.push(actionPath);
  if (entryModule && isAbsolute(entryModule)) {
    const start = dirname(safeRealpath(entryModule, realpath));
    let root = start;
    for (let dir = start; ; dir = dirname(dir)) {
      if (hasPackageJson(dir)) {
        root = dir;
        break;
      }
      if (dirname(dir) === dir) break;
    }
    candidates.push(root);
  }
  const out = new Set<string>();
  for (const candidate of candidates) {
    try {
      const real = realpath(candidate);
      if (real === sep || !statSync(real).isDirectory()) continue;
      if (roots.some((root) => within(real, root) || within(root, real))) continue;
      out.add(real);
    } catch {
      // missing: nothing to seal
    }
  }
  return [...out];
}

/**
 * The directories on `pathValue` the sandboxed user could write into, which become
 * read-only in the shell. A directory inside the checkout or the run's temp dir is the
 * agent's workspace and stays writable, and so does one only root can change (nothing to
 * guard). Entries that are relative, missing or not directories are skipped.
 */
export function writablePathDirs(
  pathValue: string | undefined,
  workspaces: readonly string[],
  probe: { isRootControlled?: (path: string) => boolean; realpath?: (path: string) => string } = {},
): string[] {
  const rootControlled = probe.isRootControlled ?? ((path: string) => isRootControlled(path));
  const realpath = probe.realpath ?? ((path: string) => realpathSync(path));
  const roots = workspaces.filter(Boolean).map((root) => safeRealpath(root, realpath));
  const out = new Set<string>();
  for (const entry of (pathValue ?? "").split(":")) {
    if (!entry || !isAbsolute(entry)) continue;
    let real: string;
    try {
      real = realpath(entry);
      if (!statSync(real).isDirectory()) continue;
    } catch {
      continue;
    }
    if (roots.some((root) => within(real, root))) continue;
    if (rootControlled(real)) continue;
    out.add(real);
  }
  return [...out];
}

function safeRealpath(path: string, realpath: (path: string) => string): string {
  try {
    return realpath(path);
  } catch {
    return normalize(path);
  }
}

/** is `child` the directory `parent` or somewhere below it? Both are absolute paths. */
export function within(child: string, parent: string): boolean {
  return child === parent || child.startsWith(parent.endsWith(sep) ? parent : parent + sep);
}

/** `/a/b/c` → [`/a`, `/a/b`]: every directory above it, shallowest first, never `/` itself. */
export function ancestorsOf(path: string): string[] {
  const out: string[] = [];
  for (let dir = dirname(normalize(path)); dir !== "/" && dir !== "."; dir = dirname(dir)) {
    out.unshift(dir);
  }
  return out;
}

/**
 * The exit status of a launch whose seal did not take: the command never runs. 125 is what
 * `env`, `timeout` and friends use for "the wrapper itself failed".
 */
export const SEAL_FAILED_STATUS = 125;

/**
 * The shell commands, run as root inside the namespace before the privilege drop, that seal
 * `assets`: every ancestor directory bound onto itself recursively (shallowest first, once
 * each), then each asset bound onto itself and remounted read-only, then a check that each
 * one that exists really is read-only. A step that fails is silent while it runs, like the
 * rest of the mount setup, but a seal that did not take is not: the check ends the launch
 * with a message on stderr and status 125 instead of starting a command that can still
 * write what it was meant to leave alone. An asset that does not exist is skipped.
 * `mount` is the absolute path of the mount program.
 *
 * The mounts are made over the paths, so a process that already holds a directory in the
 * old mount (the shell's working directory, as `unshare` leaves it) still reaches the
 * writable originals through a relative path. The caller re-enters its working directory
 * after these commands, before the privilege drop (see `reenterCommand`).
 */
export function sealCommands(assets: readonly string[], mount: string): string {
  const clean = [...new Set(assets.filter((path) => isAbsolute(path)).map(normalize))];
  if (clean.length === 0) return "";
  const m = shSingleQuote(mount);
  const ancestors = [...new Set(clean.flatMap(ancestorsOf))].sort(
    (a, b) => a.split("/").length - b.split("/").length || (a < b ? -1 : a > b ? 1 : 0),
  );
  const lineage = ancestors.map((dir) => {
    const q = shSingleQuote(dir);
    return `[ -d ${q} ] && ${m} --rbind ${q} ${q} 2>/dev/null;`;
  });
  const seals = clean.map((path) => {
    const q = shSingleQuote(path);
    return `[ -e ${q} ] && ${m} --bind ${q} ${q} 2>/dev/null && ${m} -o remount,bind,ro ${q} 2>/dev/null;`;
  });
  return [...lineage, ...seals, readOnlyCheck(clean)].join(" ");
}

/** fail the launch when any of `paths` that exists is still writable (see `sealCommands`). */
function readOnlyCheck(paths: readonly string[]): string {
  return paths
    .map((path) => {
      const q = shSingleQuote(path);
      const message = shSingleQuote(
        `the sandbox could not make ${path} read-only, so the shell was not started`,
      );
      return `{ [ ! -e ${q} ] || [ ! -w ${q} ] || { echo ${message} >&2; exit ${SEAL_FAILED_STATUS}; }; };`;
    })
    .join(" ");
}

/**
 * The command that puts the shell's working directory back through the mounts made by the
 * seal. `unshare` starts the shell with its working directory already set, in the old mount:
 * a path resolved from it (`.git/config`, `hooks/pre-commit`) never walks onto a new mount,
 * so it would still reach the writable originals. A `cd` to the same path walks the new
 * mounts. Run it as root, after every mount and before the privilege drop; the working
 * directory survives the `exec` of `setpriv`. A directory that cannot be entered ends the
 * launch (status 125) rather than leaving the command in the unsealed one.
 */
export function reenterCommand(cwd: string): string {
  const q = shSingleQuote(cwd);
  const message = shSingleQuote(
    `the sandbox could not enter ${cwd} after sealing it, so the shell was not started`,
  );
  return `cd -- ${q} || { echo ${message} >&2; exit ${SEAL_FAILED_STATUS}; };`;
}

/**
 * Directories and files under the runner's real home that hold credentials a step may have
 * left there: the CLIs' config (`gh`, gcloud and the rest live in `.config`), the cloud
 * credentials, the container and cluster configs, ssh and gpg keys, and the plain-text
 * credential files of git, npm, yarn, pip, gem, NuGet, wget, cargo, Maven, Gradle, Terraform and OpenTofu, Vault, Postgres
 * and curl. It must stay a superset of `RUNNER_HOME_READ_TARGETS` in `nativeFsDenies.ts`, the
 * files the agent's native Read is denied (a test holds the two together). The host adds the ones
 * its own tools write (`HomeCredentialPaths`); it cannot take one of these away.
 */
const HOME_HIDDEN_DIRS = [
  ".config",
  ".aws",
  ".azure",
  ".docker",
  ".kube",
  ".ssh",
  ".gnupg",
  ".terraform.d",
  ".tofu.d",
  // NuGet's config, with its source passwords; the package cache beside it stays readable
  ".nuget/NuGet",
] as const;
const HOME_HIDDEN_FILES = [
  ".netrc",
  ".npmrc",
  ".pypirc",
  ".git-credentials",
  ".terraformrc",
  ".vault-token",
  ".yarnrc.yml",
  ".yarnrc",
  ".cargo/credentials",
  ".cargo/credentials.toml",
  ".m2/settings.xml",
  ".m2/settings-security.xml",
  ".gradle/gradle.properties",
  ".bunfig.toml",
  ".pgpass",
  ".pip/pip.conf",
  ".wgetrc",
  ".curlrc",
  ".gemrc",
  ".gem/credentials",
  ".local/share/gem/credentials",
] as const;

/**
 * Credential directories and files under the runner's home that a host adds to the built-in
 * ones: those its own tools write, which no generic list can know. Each is a path relative to
 * the home (`.tool.d`, `.config/tool/credentials`), covered exactly like the built-in ones.
 */
export interface HomeCredentialPaths {
  /** Directories, each covered with an empty read-only tmpfs. */
  readonly dirs?: readonly string[];
  /** Files, each covered with `/dev/null`. */
  readonly files?: readonly string[];
}

/**
 * `name` as a path inside a home, or a throw: a cover meant for the home must stay in it. A
 * trailing slash is dropped: `[ -f 'x/' ]` is false for a file, so a file named that way would
 * never be covered, and a directory named that way would be covered twice.
 */
function homeRelative(name: string): string {
  const path = normalize(name).replace(/\/+$/, "");
  if (isAbsolute(name) || path === "." || path === ".." || path.startsWith("../")) {
    throw new Error(
      `the sandbox host's home credential path ${JSON.stringify(name)} is not a path inside the home; refusing to start the shell`,
    );
  }
  return path;
}

/**
 * The commands that make the runner's real home directory read-only for the shell, which
 * has a home of its own (see `shellHomeEnv`). What a command writes into the runner's home
 * is what the host's unsandboxed spawns read afterwards (`~/.gitconfig`, a tool's own config
 * file, a pipx venv under `~/.local`), and the same user owns all of it. The home is bound
 * onto itself recursively and remounted read-only (the top mount only, so the mounts below it
 * keep their own flags), then each workspace inside it (the checkout and the run's temp dir,
 * which sit under the home on a hosted runner) is bound recursively again and remounted
 * writable. Run it after `sealCommands`, so the seals below the home survive in the copy.
 * Empty for a home that is not an absolute directory path, is `/`, is itself a workspace, or
 * does not exist.
 *
 * Read-only is not enough for what a step left there to be read: the shell can still send
 * what it reads to an allowed host. The credential directories and files of
 * `HOME_HIDDEN_DIRS` / `HOME_HIDDEN_FILES`, then the host's (`hostPaths`), are therefore
 * covered by an empty read-only tmpfs (or `/dev/null`) after the home is sealed, so the shell
 * sees nothing in them. The shell has a home of its own and uses none of them. A path that
 * holds or sits inside a workspace is left alone, and one that exists but cannot be covered
 * ends the launch. A host path that is not inside the home throws, whatever the home.
 */
export function homeSealCommands(
  home: string | undefined,
  workspaces: readonly string[],
  mount: string,
  hostPaths: HomeCredentialPaths = {},
  exists: (path: string) => boolean = isDirectory,
): string {
  const hostDirs = (hostPaths.dirs ?? []).map(homeRelative);
  const hostFiles = (hostPaths.files ?? []).map(homeRelative);
  if (!home || !isAbsolute(home)) return "";
  const root = normalize(home).replace(/\/+$/, "");
  if (root === "" || root === sep || !exists(root)) return "";
  const m = shSingleQuote(mount);
  const q = shSingleQuote(root);
  const spaces = [...new Set(workspaces.filter((ws) => ws && isAbsolute(ws)).map(normalize))];
  // a home that IS a workspace is the agent's to write: nothing to make read-only
  if (spaces.includes(root)) return "";
  const inside = spaces.filter((ws) => within(ws, root)).sort();
  const writable = inside.map((ws) => {
    const w = shSingleQuote(ws);
    return `[ -d ${w} ] && ${m} --rbind ${w} ${w} 2>/dev/null && ${m} -o remount,bind,rw ${w} 2>/dev/null;`;
  });
  const message = shSingleQuote(
    `the sandbox could not make ${root} read-only, so the shell was not started`,
  );
  const hide = (name: string, kind: "dir" | "file"): string[] => {
    const path = join(root, name);
    if (spaces.some((ws) => within(ws, path) || within(path, ws))) return [];
    const p = shSingleQuote(path);
    const failed = shSingleQuote(
      `the sandbox could not hide ${path} from the shell, so the shell was not started`,
    );
    const cover =
      kind === "dir"
        ? `${m} -t tmpfs -o ro tmpfs ${p} 2>/dev/null`
        : `${m} --bind /dev/null ${p} 2>/dev/null`;
    return [
      `[ ! -${kind === "dir" ? "d" : "f"} ${p} ] || ${cover} || { echo ${failed} >&2; exit ${SEAL_FAILED_STATUS}; };`,
    ];
  };
  return [
    `${m} --rbind ${q} ${q} 2>/dev/null && ${m} -o remount,bind,ro ${q} 2>/dev/null;`,
    ...writable,
    `{ [ ! -w ${q} ] || { echo ${message} >&2; exit ${SEAL_FAILED_STATUS}; }; };`,
    ...HOME_HIDDEN_DIRS.flatMap((name) => hide(name, "dir")),
    ...HOME_HIDDEN_FILES.flatMap((name) => hide(name, "file")),
    // the host's own, each once and never one the built-in lists already cover
    ...[...new Set(hostDirs)]
      .filter((name) => !(HOME_HIDDEN_DIRS as readonly string[]).includes(name))
      .flatMap((name) => hide(name, "dir")),
    ...[...new Set(hostFiles)]
      .filter((name) => !(HOME_HIDDEN_FILES as readonly string[]).includes(name))
      .flatMap((name) => hide(name, "file")),
  ].join(" ");
}

/**
 * The commands, run as root inside the namespace before the privilege drop, that put a new
 * tmpfs owned by `owner` over `home` (a directory the host made for one command). The tmpfs
 * exists in this namespace only: the shell and the host see the empty directory under it,
 * so nothing the agent wrote earlier is in the home and nothing it writes during the run can
 * reach it. A mount that fails ends the launch with status 125 and a message, never a
 * command with no home of its own.
 */
export function privateHomeCommands(
  home: string,
  mount: string,
  owner: { uid: number; gid: number },
): string {
  const failed = shSingleQuote(
    `the sandbox could not give the command a home of its own at ${home}, so it was not started`,
  );
  return (
    `${shSingleQuote(mount)} -t tmpfs -o mode=0700,uid=${owner.uid},gid=${owner.gid} tmpfs ${shSingleQuote(home)} ` +
    `|| { echo ${failed} >&2; exit ${SEAL_FAILED_STATUS}; };`
  );
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/**
 * The directories `pipx` installs tools into, from the environment: the venvs
 * (`PIPX_HOME`, where a Python tool the host runs keeps its code) and the shims
 * (`PIPX_BIN_DIR`). The host's own spawns run what is in them, so the shell must not be
 * able to write there. An entry that is not an existing directory, or sits inside a
 * workspace, is skipped.
 */
export function toolInstallDirs(
  env: {
    PIPX_HOME?: string | undefined;
    PIPX_BIN_DIR?: string | undefined;
    RUNNER_TOOL_CACHE?: string | undefined;
  },
  workspaces: readonly string[],
  probe: { realpath?: (path: string) => string } = {},
): string[] {
  const realpath = probe.realpath ?? ((path: string) => realpathSync(path));
  const roots = workspaces.filter(Boolean).map((root) => safeRealpath(root, realpath));
  const out = new Set<string>();
  for (const entry of [env.PIPX_HOME, env.PIPX_BIN_DIR, env.RUNNER_TOOL_CACHE]) {
    if (!entry || !isAbsolute(entry)) continue;
    try {
      const real = realpath(entry);
      if (real === sep || !statSync(real).isDirectory()) continue;
      if (roots.some((root) => within(real, root) || within(root, real))) continue;
      out.add(real);
    } catch {
      // missing: nothing to seal
    }
  }
  return [...out];
}

/** Directories too wide to seal as one tool's install: the file alone is sealed there. */
const SHARED_DIRS: readonly string[] = [
  "/",
  "/home",
  "/opt",
  "/tmp",
  "/usr",
  "/usr/lib",
  "/usr/lib64",
  "/usr/local",
  "/usr/local/lib",
  "/usr/local/share",
  "/usr/share",
  "/var",
];

/**
 * The installs behind the links in the PATH directories. A read-only `bin` does not protect a
 * tool whose link points at a file somewhere else, so for each link to a file that the user
 * could change, what holds that file is sealed too: the outermost `node_modules` it is in, else
 * the parent of its `bin` directory, else its directory, and the file alone where that would be
 * a shared directory, the home, or one that holds a workspace. A target inside a workspace is
 * the agent's to write and is left alone, as is one only root can change.
 *
 * A directory that holds a link on the way (`current -> v1`) is sealed as well, or the link
 * could be pointed elsewhere. Not where it is shared, the home, or holds a workspace.
 */
export function linkedToolDirs(
  pathValue: string | undefined,
  workspaces: readonly string[],
  home: string | undefined,
  probe: { isRootControlled?: (path: string) => boolean } = {},
): string[] {
  const rootControlled = probe.isRootControlled ?? ((path: string) => isRootControlled(path));
  const realpath = (path: string) => realpathSync(path);
  const roots = workspaces.filter(Boolean).map((root) => safeRealpath(root, realpath));
  const shared = new Set(SHARED_DIRS);
  if (home && isAbsolute(home)) shared.add(safeRealpath(home, realpath));
  const out = new Set<string>();
  const holders = new Set<string>();
  const entries = new Set((pathValue ?? "").split(":").filter((entry) => isAbsolute(entry)));
  for (const entry of entries) {
    for (const holder of linkHolders(entry)) holders.add(holder);
    let links: string[];
    try {
      links = readdirSync(entry, { withFileTypes: true })
        .filter((item) => item.isSymbolicLink())
        .map((item) => join(entry, item.name));
    } catch {
      continue;
    }
    for (const link of links) {
      let target: string;
      try {
        target = realpathSync(link);
        if (!statSync(target).isFile()) continue;
      } catch {
        continue;
      }
      for (const holder of linkHolders(link)) holders.add(holder);
      if (roots.some((root) => within(target, root)) || rootControlled(target)) continue;
      const install = installRoot(target);
      const tooWide = shared.has(install) || roots.some((root) => within(root, install));
      out.add(tooWide ? target : install);
    }
  }
  // the PATH directories are sealed by `writablePathDirs`
  for (const entry of entries) holders.delete(safeRealpath(entry, realpath));
  for (const holder of holders) {
    const inWorkspace = roots.some((root) => within(holder, root) || within(root, holder));
    if (!inWorkspace && !shared.has(holder) && !rootControlled(holder)) out.add(holder);
  }
  return [...out];
}

/** the real path of every directory that holds a symlink met on the way along `path`. */
function linkHolders(path: string): string[] {
  const out: string[] = [];
  let pending = path.split(sep);
  let current: string = sep;
  // as many links as the kernel follows
  for (let hops = 0; pending.length > 0 && hops <= 40; ) {
    const part = pending.shift();
    if (!part || part === ".") continue;
    if (part === "..") {
      current = dirname(current);
      continue;
    }
    const next = join(current, part);
    try {
      if (!lstatSync(next).isSymbolicLink()) {
        current = next;
        continue;
      }
      const to = readlinkSync(next);
      out.push(current);
      hops++;
      if (isAbsolute(to)) current = sep;
      pending = [...to.split(sep), ...pending];
    } catch {
      break;
    }
  }
  return out;
}

function installRoot(file: string): string {
  const modules = `${sep}node_modules`;
  const at = file.indexOf(`${modules}${sep}`);
  if (at >= 0) return file.slice(0, at + modules.length);
  const dir = dirname(file);
  if (basename(dir) !== "bin") return dir;
  const parent = dirname(dir);
  return SHARED_DIRS.includes(parent) ? dir : parent;
}
