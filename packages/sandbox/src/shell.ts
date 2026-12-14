import {
  type ChildProcess,
  spawn as nodeSpawn,
  type SpawnSyncOptionsWithStringEncoding,
  spawnSync,
} from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { neutraliseRunnerCommands } from "@arkwarden/core/logger";
import { redactSecrets } from "@arkwarden/core/redact";
import { type EnvMode, resolveEnv } from "@arkwarden/core/secrets";
import { trackChild, untrackChild } from "./subprocess.ts";

interface ShellOptions {
  cwd?: string;
  encoding?:
    | "utf-8"
    | "utf8"
    | "ascii"
    | "base64"
    | "base64url"
    | "hex"
    | "latin1"
    | "ucs-2"
    | "ucs2"
    | "utf16le";
  log?: boolean;
  /**
   * env mode: "restricted" (default) filters secrets, "inherit" passes full env,
   * or provide a custom env object (merged with restricted base)
   */
  env?: EnvMode;
  /**
   * Called when the command exits non-zero, and when it could not complete. The
   * return value is ignored: `$` still returns the trimmed stdout for an ordinary
   * non-zero exit, but it THROWS after calling this for a timeout (`ETIMEDOUT`) or an
   * output-cap overflow (`ENOBUFS`), because the output is then cut off and
   * returning it as the result would pass a truncated file off as a whole one.
   * `error` carries the spawn error code (`ETIMEDOUT`, `ENOBUFS`, `ENOENT`, ...) and
   * `signal` the signal that ended the child, so a handler can tell those causes
   * from an exit status.
   */
  onError?: (result: {
    status: number;
    stdout: string;
    stderr: string;
    error?: string;
    signal?: string;
  }) => void;
  /** wall-clock cap in ms; defaults to DEFAULT_TIMEOUT_MS. a stalled remote or
   * wedged repo hook would otherwise hang until the run-level idle watchdog. */
  timeoutMs?: number;
  /** stdout/stderr cap in bytes; defaults to DEFAULT_MAX_BUFFER. node's 1 MiB
   * spawnSync default silently truncates large `git diff` output into a
   * generic failure. */
  maxBuffer?: number;
}

/** the longest legitimate `$` call is a git clone/fetch of a large repo, well
 * under this. */
export const DEFAULT_TIMEOUT_MS = 10 * 60_000;
/** big-PR `git diff` output can far exceed node's 1 MiB default. */
export const DEFAULT_MAX_BUFFER = 64 * 1024 * 1024;

/**
 * Execute a shell command safely using spawnSync with argument arrays.
 * Prevents shell injection by avoiding string interpolation in shell commands.
 *
 * SECURITY: by default, env vars are filtered to remove secrets (tokens, keys, passwords).
 * this prevents malicious code (git hooks, npm scripts, etc.) from exfiltrating credentials.
 * use env: "inherit" only when absolutely necessary.
 *
 * On POSIX the child runs in its own process group, and on a timeout or an output overflow
 * the whole group is killed with SIGKILL, as `$async` does, so a descendant the command
 * started does not outlive the call. On Windows only the direct child is killed.
 *
 * @param cmd - The command to execute
 * @param args - Array of arguments to pass to the command
 * @param options - Optional configuration (cwd, encoding, onError)
 * @returns The trimmed stdout output
 * @throws Error if command fails and no onError handler is provided
 * @deprecated blocks the event loop for the whole command (up to the 10-minute default
 * timeout). Use `$async` in async code; this stays for synchronous call sites only.
 */
export function $(cmd: string, args: string[], options?: ShellOptions): string {
  const encoding = options?.encoding ?? "utf-8";
  const env = resolveEnv(options?.env);

  // CRITICAL: use "ignore" for stdin instead of "inherit" to avoid breaking MCP transport
  // when running inside an MCP server, stdin is used for JSON-RPC protocol
  const timeout = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const killsGroup = process.platform !== "win32";
  const spawnOptions: SpawnSyncOptionsWithStringEncoding & { detached: boolean } = {
    stdio: ["ignore", "pipe", "pipe"],
    encoding,
    cwd: options?.cwd,
    env,
    timeout,
    // spawnSync sends SIGTERM by default and then waits for the child, so a child
    // that ignores it holds this (synchronous) call, and the host's event loop,
    // well past `timeoutMs`.
    killSignal: "SIGKILL",
    maxBuffer: options?.maxBuffer ?? DEFAULT_MAX_BUFFER,
    // its own process group, as `$async` does, so the kill below reaches what the command
    // started too. spawnSync honours `detached` (the typings omit it); POSIX only, as there.
    detached: killsGroup,
  };
  const result = spawnSync(cmd, args, spawnOptions);
  const code = (result.error as NodeJS.ErrnoException | undefined)?.code;

  // On a timeout or an output overflow spawnSync kills only the direct child (and closes its
  // pipes, so it returns even when a descendant still holds them). A descendant that was
  // backgrounded or ignores SIGTERM would outlive the bound the caller asked for, so the
  // whole group is killed here, as `$async` kills it. An ordinary exit leaves the group
  // alone: a command may legitimately leave a daemon behind (git's auto-gc does).
  if (killsGroup && result.pid && (code === "ETIMEDOUT" || code === "ENOBUFS")) {
    try {
      process.kill(-result.pid, "SIGKILL");
    } catch {
      // the group is already gone
    }
  }

  return settle(cmd, args, options, {
    status: result.status,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
    code,
    signal: result.signal,
    errorMessage: result.error?.message,
  });
}

/** how a child ended, in the terms `settle` needs; the same for `$` and `$async`. */
type Outcome = {
  /** the exit status, or null when it was killed or never started */
  status: number | null;
  stdout: string;
  stderr: string;
  /** the spawn error code (`ETIMEDOUT`, `ENOBUFS`, `ENOENT`, ...) */
  code: string | undefined;
  signal: string | null | undefined;
  errorMessage: string | undefined;
};

/** what the child printed, as it goes to the host's own log: secrets masked, runner commands defused. */
function echoable(text: string): string {
  return neutraliseRunnerCommands(redactSecrets(text));
}

/** echo what the child printed, then return its trimmed stdout or throw how it failed. */
function settle(
  cmd: string,
  args: string[],
  options: ShellOptions | undefined,
  result: Outcome,
): string {
  const { stdout, stderr } = result;
  const timeout = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  // Write output to process streams so it behaves like stdio: "inherit"
  // CRITICAL: when running inside an MCP server, stdout is used for JSON-RPC protocol
  // so we must write to stderr instead to avoid corrupting the protocol
  // Only log if log option is not explicitly set to false. What the child printed is
  // masked first: this stream is the host's own log, and a command can echo a token.
  if (options?.log !== false) {
    // if stdout is a TTY, it's safe to write to it; otherwise it's likely a pipe used for JSON-RPC
    const canWriteToStdout = process.stdout.isTTY === true;
    if (stdout) {
      if (canWriteToStdout) {
        process.stdout.write(echoable(stdout));
      } else {
        // stdout is a pipe (MCP context) - write to stderr instead
        process.stderr.write(echoable(stdout));
      }
    }
    if (stderr) {
      process.stderr.write(echoable(stderr));
    }
  }

  // Handle errors
  if (result.status !== 0) {
    // spawn-level failures (timeout, output-cap overflow, missing binary)
    // report through result.error with status null — name the cause instead
    // of a generic failure so the caller can react (narrow the diff, retry).
    const code = result.code;
    const errorResult = {
      status: result.status ?? -1,
      stdout,
      stderr,
      ...(code ? { error: code } : {}),
      ...(result.signal ? { signal: result.signal } : {}),
    };

    if (options?.onError) {
      options.onError(errorResult);
      // a timeout or an output overflow leaves stdout cut off; handing that back as
      // the command's result is how a truncated `git show` read as a whole file.
      if (code !== "ETIMEDOUT" && code !== "ENOBUFS") return stdout.trim();
    }

    if (code === "ETIMEDOUT") {
      throw new Error(echoable(`Command timed out after ${timeout}ms: ${cmd} ${args.join(" ")}`));
    }
    if (code === "ENOBUFS") {
      throw new Error(
        echoable(
          `Command output exceeded the ${options?.maxBuffer ?? DEFAULT_MAX_BUFFER}-byte cap: ${cmd} ${args.join(" ")} — narrow the invocation (e.g. path-limit the diff)`,
        ),
      );
    }

    // many git subcommands write context-bearing diagnostics to stdout, not
    // stderr (merge conflicts, cherry-pick rejections, diff --exit-code,
    // ls-files --error-unmatch). Falling back to "Unknown error" robbed the
    // caller of any signal and forced an extra round-trip.
    const detail = [stderr, stdout, result.errorMessage]
      .map((s) => s?.trim())
      .filter(Boolean)
      .join("\n");
    // the message is what a caller logs, and it holds the child's own output
    throw new Error(
      echoable(`Command failed with exit code ${errorResult.status}: ${detail || "Unknown error"}`),
    );
  }

  return stdout.trim();
}

/**
 * `$` that does not stop the host while the command runs: the same arguments, options,
 * environment filtering, output echo and errors, resolved from the child's events.
 *
 * Use it for anything that can take a while (a clone or fetch, a range-diff or a diff of a
 * large pull request, a build); `$` is for the short reads, where blocking the event loop
 * for a few milliseconds is cheaper than awaiting. While `$` runs, nothing else in the
 * process does: not the other tool calls, the heartbeat nor the idle watchdog, up to its
 * 10-minute timeout. This one is bounded the same two ways, and the memory it can hold is
 * bounded too: each stream is read only up to `maxBuffer` bytes, and the child, with its
 * whole process group (the command's own children included), is killed
 * (SIGKILL, as `$` does) the moment either stream passes it or `timeoutMs` elapses. Both
 * reject right away rather than waiting for the child's pipes to close, which a grandchild
 * that inherited them could hold open indefinitely.
 *
 * It is tracked like `spawn`'s children, so an exit signal in the host kills it too.
 *
 * @returns The trimmed stdout output
 * @throws Error under the same conditions as `$`
 */
export function $async(cmd: string, args: string[], options?: ShellOptions): Promise<string> {
  const encoding = options?.encoding ?? "utf-8";
  const timeout = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBuffer = options?.maxBuffer ?? DEFAULT_MAX_BUFFER;
  const killsGroup = process.platform !== "win32";

  return new Promise<string>((resolve, reject) => {
    const chunks: Record<"stdout" | "stderr", Buffer[]> = { stdout: [], stderr: [] };
    const sizes = { stdout: 0, stderr: 0 };
    let settled = false;
    let timer: NodeJS.Timeout | undefined;
    let child: ChildProcess | undefined;

    const finish = (end: Pick<Outcome, "status" | "code" | "signal" | "errorMessage">): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (child) {
        untrackChild(child);
        // a killed child's pipes may be held open by a grandchild; stop listening
        child.stdout?.destroy();
        child.stderr?.destroy();
      }
      try {
        resolve(
          settle(cmd, args, options, {
            ...end,
            // like spawnSync, a command that did not complete has no exit status
            status: end.code ? null : end.status,
            stdout: Buffer.concat(chunks.stdout).toString(encoding),
            stderr: Buffer.concat(chunks.stderr).toString(encoding),
          }),
        );
      } catch (err) {
        reject(err);
      }
    };

    try {
      child = nodeSpawn(cmd, args, {
        // CRITICAL: "ignore" for stdin, as in `$` (see there)
        stdio: ["ignore", "pipe", "pipe"],
        cwd: options?.cwd,
        env: resolveEnv(options?.env),
        // its own process group, so the kill on a timeout or overflow reaches what the command
        // started as well (a build daemon, a background job). POSIX only: on Windows `detached`
        // opens a console window and the group signal does not exist.
        detached: killsGroup,
        windowsHide: true,
      });
    } catch (err) {
      reject(err);
      return;
    }
    const running = child;
    trackChild({ child: running, killGroup: killsGroup });

    const kill = (code: "ETIMEDOUT" | "ENOBUFS"): void => {
      let groupKilled = false;
      if (killsGroup && running.pid) {
        try {
          process.kill(-running.pid, "SIGKILL");
          groupKilled = true;
        } catch {
          // the group is gone or was never made: signal the child itself
        }
      }
      if (!groupKilled) running.kill("SIGKILL");
      finish({ status: null, code, signal: "SIGKILL", errorMessage: undefined });
    };

    for (const name of ["stdout", "stderr"] as const) {
      running[name]?.on("data", (data: Buffer) => {
        if (settled) return;
        // keep what fits, so the output of an over-long run is still there for onError
        const room = maxBuffer - sizes[name];
        if (data.length > room) {
          chunks[name].push(data.subarray(0, Math.max(0, room)));
          sizes[name] = maxBuffer;
          kill("ENOBUFS");
          return;
        }
        chunks[name].push(data);
        sizes[name] += data.length;
      });
    }

    timer = setTimeout(() => kill("ETIMEDOUT"), timeout);
    running.on("error", (err: NodeJS.ErrnoException) =>
      finish({ status: null, code: err.code ?? "ESPAWN", signal: null, errorMessage: err.message }),
    );
    running.on("close", (status, signal) =>
      finish({ status, code: undefined, signal, errorMessage: undefined }),
    );
  });
}

/**
 * Environment that makes git read no user or system configuration.
 *
 * `HOME` and `XDG_CONFIG_HOME` are in the default safe list, so a bare git child reads
 * `~/.gitconfig` and `$XDG_CONFIG_HOME/git/config`, and the system file. Any of them can
 * run a program (`core.fsmonitor`, `core.gitProxy`, `gpg.program`) or move a credential
 * (`url.<base>.insteadOf`, `http.proxy`, `http.sslVerify`, `include.path`), and whatever
 * can write one of them as the same user has made the call do its bidding.
 * `GIT_CONFIG_GLOBAL` replaces BOTH the home and the XDG file, `GIT_CONFIG_NOSYSTEM`
 * drops the system one, and the next two block configuration injected through the
 * environment (the `KEY_n`/`VALUE_n` form and the legacy quoted list). `GIT_PROXY_COMMAND`
 * empty stops `core.gitProxy` from any file running a program for a `git://` remote. The
 * repository's own `.git/config` is still read: pass `-c` overrides, as `gitExec` does for
 * `safe.directory`, for anything that must not come from there.
 */
export const GIT_CONFIG_ISOLATION_ENV: Readonly<Record<string, string>> = Object.freeze({
  GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_COUNT: "0",
  GIT_CONFIG_PARAMETERS: "",
  // `core.gitProxy` can not be pinned with `-c`: git keeps the FIRST value it reads and
  // the repository's own config is read before the command line, so a planted one wins.
  // The environment variable is read first, and an empty one skips the config key.
  GIT_PROXY_COMMAND: "",
});

/**
 * the top of the repository that holds `cwd`, for `safe.directory`. git matches that
 * setting against the repository root, so the working directory only works when it is
 * the root; in a monorepo subdirectory of a repository owned by another user (a job
 * container) it would still report "dubious ownership".
 *
 * the root is found by walking up to the nearest `.git` (a directory, or a file for a
 * worktree or submodule), not by running `git rev-parse --show-toplevel`: that command
 * would read the untrusted repository's own config, and it fails with the very error
 * this setting is there to prevent. nothing is executed and nothing is read from the
 * repository. when no `.git` is found, or the check throws, the working directory is
 * used, which is what was passed before.
 *
 * git compares `safe.directory` with the real path of the repository, so the walk starts
 * from the real path of `cwd` and the result is a real path (a symlinked checkout would
 * otherwise still report "dubious ownership", or resolve to the repository the link's name
 * sits in rather than the one it points to).
 *
 * a `.git` that is trusted is one a checkout could have made: the walk does not leave
 * `GITHUB_WORKSPACE` when `cwd` is inside it, and never accepts the filesystem root or a
 * shared temporary directory itself, where any local user can plant a `.git` and have it
 * declared safe.
 */
export function gitRepositoryRoot(cwd: string): string {
  try {
    const start = realPathOfDeepest(resolve(cwd));
    const ceiling = workspaceCeiling(start);
    const shared = sharedDirectories();
    let dir = start;
    for (;;) {
      const parent = dirname(dir);
      if (parent === dir || shared.has(dir)) return cwd;
      if (existsSync(join(dir, ".git"))) return dir;
      if (dir === ceiling) return cwd;
      dir = parent;
    }
  } catch {
    return cwd;
  }
}

/** `path` with the symlinks of its deepest existing ancestor resolved; what does not exist is kept as written. */
function realPathOfDeepest(path: string): string {
  const missing: string[] = [];
  let dir = path;
  for (;;) {
    try {
      return join(realpathSync(dir), ...missing.reverse());
    } catch {
      const parent = dirname(dir);
      if (parent === dir) return path;
      missing.push(basename(dir));
      dir = parent;
    }
  }
}

/** The real path of `GITHUB_WORKSPACE` when `start` is inside it: the walk goes no higher. */
function workspaceCeiling(start: string): string | undefined {
  const workspace = process.env.GITHUB_WORKSPACE;
  if (!workspace) return undefined;
  try {
    const real = realpathSync(resolve(workspace));
    const inside = relative(real, start);
    return inside === "" || (!inside.startsWith("..") && !isAbsolute(inside)) ? real : undefined;
  } catch {
    return undefined;
  }
}

/** Directories every local user can write to, as real paths. */
function sharedDirectories(): Set<string> {
  const shared = new Set<string>();
  for (const candidate of [tmpdir(), "/tmp", "/var/tmp", "/dev/shm"]) {
    try {
      shared.add(realpathSync(candidate));
    } catch {
      // not present on this system
    }
  }
  return shared;
}

/**
 * Repository-config keys that make git run a program, pinned on the command line, which
 * wins over anything in the repository's `.git/config`. A workspace an agent can write to
 * can hold `core.fsmonitor`, a hook (`core.hooksPath` or `.git/hooks`), `core.sshCommand`, a
 * `credential.helper`, a signing program (`gpg.program` with `commit.gpgSign`) or an editor, and the next host-side `git status`, `commit` or `fetch` would run
 * it with the host's authority, outside the agent's sandbox. Every key here is
 * single-valued, where the last value wins; `core.gitProxy` is multi-valued and the first
 * wins, so it is handled by the environment instead (see `GIT_CONFIG_ISOLATION_ENV`).
 * This list leaves out `core.hooksPath`, which a caller that opts into hooks must keep
 * out; `gitExec` adds it.
 *
 * Not covered: programs named by a user-chosen section (`filter.<name>.*`,
 * `diff.<name>.command|textconv`, `merge.<name>.driver`) and `diff.external`, which can not
 * be neutralised without knowing the name or breaking the command, so a caller that runs
 * `diff`, `add` or `merge` in a workspace the agent can write to must still deny the writes
 * to `.git/config` and `.gitattributes`.
 */
export const GIT_PROGRAM_PINS: readonly string[] = Object.freeze(
  [
    "core.fsmonitor=false",
    "core.sshCommand=ssh",
    // `core.gitProxy` is not here: a `-c` value loses to the repository's own, so it is
    // switched off with `GIT_PROXY_COMMAND` in `GIT_CONFIG_ISOLATION_ENV`, and the
    // unauthenticated `git://` transport it serves is refused outright.
    "protocol.git.allow=never",
    "credential.helper=",
    "core.askPass=",
    "core.pager=cat",
    "protocol.ext.allow=never",
    // a local `file` remote runs the `uploadpack`/`receivepack` named in the repository's config
    "protocol.file.allow=never",
    // signing runs `gpg.program`, `gpg.ssh.program` or `gpg.x509.program`; turn signing off
    // and point each at the stock tool, so a planted value is not the program that runs
    "commit.gpgSign=false",
    "tag.gpgSign=false",
    "push.gpgSign=false",
    "tag.forceSignAnnotated=false",
    "gpg.program=gpg",
    "gpg.ssh.program=ssh-keygen",
    "gpg.x509.program=gpgsm",
    // editors git starts for a message or a rebase todo list, and the command that lists alternate refs
    "core.editor=true",
    "sequence.editor=true",
    "core.alternateRefsCommand=",
  ].flatMap((setting) => ["-c", setting]),
);

/** `GIT_PROGRAM_PINS` and the hooks directory, for a call that never runs a hook. */
const GIT_PINNED_CONFIG: readonly string[] = Object.freeze([
  "-c",
  `core.hooksPath=${process.platform === "win32" ? "NUL" : "/dev/null"}`,
  ...GIT_PROGRAM_PINS,
]);

interface GitExecOptions extends Omit<ShellOptions, "env"> {
  /** extra environment, merged over the restricted base and the isolation set. */
  env?: Record<string, string>;
  /** the git executable; defaults to `git` from `PATH`. Pass a verified path when one exists. */
  gitPath?: string;
}

/**
 * Run git through `$` with the user and system configuration switched off.
 *
 * @deprecated Use `createGitExec` from `@arkwarden/sandbox/gitExec`, which also neutralises the
 * per-name `filter`, `diff` and `merge` drivers a repository defines and allows https only.
 *
 * Repository-local keys that run a program (fsmonitor, hooks, ssh command, credential
 * helper) are pinned too, so a `.git/config` or hook planted by the agent is not run by the
 * host; see `GIT_PINNED_CONFIG` for what stays out of reach.
 *
 * Use this instead of `$("git", ...)`: that form lets `~/.gitconfig` run a program or
 * rewrite a remote. `actions/checkout` records `safe.directory` in the global file, which
 * is now ignored, so it is passed on the command line, where git accepts it.
 */
export function gitExec(args: string[], options: GitExecOptions = {}): string {
  const [cmd, fullArgs, shellOptions] = gitInvocation(args, options);
  return $(cmd, fullArgs, shellOptions);
}

/**
 * `gitExec` that does not block the host (see `$async`): for the git calls that can run
 * long, such as a fetch, a range-diff or a diff of a large change.
 *
 * @deprecated Use `createGitExec` from `@arkwarden/sandbox/gitExec` (see `gitExec`).
 */
export function gitExecAsync(args: string[], options: GitExecOptions = {}): Promise<string> {
  const [cmd, fullArgs, shellOptions] = gitInvocation(args, options);
  return $async(cmd, fullArgs, shellOptions);
}

function gitInvocation(
  args: string[],
  options: GitExecOptions,
): [cmd: string, args: string[], options: ShellOptions] {
  const { gitPath, env, ...rest } = options;
  const cwd = options.cwd ?? process.cwd();
  return [
    gitPath ?? "git",
    [...GIT_PINNED_CONFIG, "-c", `safe.directory=${gitRepositoryRoot(cwd)}`, ...args],
    { ...rest, cwd, env: { ...GIT_CONFIG_ISOLATION_ENV, ...env } },
  ];
}
