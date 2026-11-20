/**
 * git authentication via GIT_ASKPASS.
 *
 * a localhost HTTP server serves tokens via UUID codes whose lifetime is
 * bounded by the parent $git() invocation: register() makes the code active,
 * the script (and any sibling subprocess — e.g. git-lfs pre-push) can fetch
 * the token any number of times, and $git()'s finally calls revoke() to
 * close the window. each $git() call writes a unique askpass script with
 * the server port+code baked into the file body — no secrets in subprocess
 * env. a replay of a revoked code trips a 409 and revokes the underlying
 * github installation token.
 */

import { execSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, realpathSync, unlinkSync } from "node:fs";
import { errorMessage } from "@infraweaver-io/core/errors";
import { log } from "@infraweaver-io/core/logger";
import { redactSecrets } from "@infraweaver-io/core/redact";
import { filterEnv } from "@infraweaver-io/core/secrets";
import { $, GIT_CONFIG_ISOLATION_ENV } from "@infraweaver-io/sandbox/shell";
import { spawn } from "@infraweaver-io/sandbox/subprocess";
import type { GitAuthServer } from "./gitAuthServer.ts";

type SafeGitSubcommand = "fetch" | "push";

type GitAuthOptions = {
  token: string;
  cwd?: string;
  // when true (the default), this invocation runs with `core.hooksPath=/dev/null`
  // so a repo-/agent-planted git hook (e.g. a `pre-push` written into
  // `.git/hooks` or via an agent-set `core.hooksPath`) cannot fire while
  // GIT_ASKPASS is live and read the installation token back out of the askpass
  // script. Callers pass `false` only when the operator has granted full trust
  // (shell: enabled), where honoring repo hooks (e.g. git-lfs pre-push upload)
  // is intended and the agent could read the token through its shell anyway.
  disableHooks?: boolean;
  // the only host this call may send the token to (with its port when not the
  // default). The askpass script reads the host out of git's credential prompt and
  // refuses any other, and anything but https. Defaults to the host of
  // GITHUB_SERVER_URL, or github.com.
  allowedHost?: string;
  // wall-clock cap for the git process in ms (default 30 minutes). A remote that
  // accepts the connection and then stalls would otherwise hold the run, with the
  // askpass code live, until the job limit. Raise it for very large pushes.
  timeoutMs?: number;
};

/** generous enough for a large LFS push or a first fetch of a big repository. */
export const DEFAULT_GIT_TIMEOUT_MS = 30 * 60_000;

type GitResult = {
  stdout: string;
  stderr: string;
};

// --- git binary resolution and tamper detection ---

type GitBinaryInfo = {
  path: string;
  sha256: string;
};

let gitBinary: GitBinaryInfo | undefined;

function hashFile(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

/**
 * resolve and fingerprint the git binary. must be called once at startup
 * (in main()) before any agent code runs, so the path and hash reflect
 * the untampered binary.
 *
 * resolves symlinks via realpath so the hash is of the actual binary.
 * a malicious agent with sudo could replace the binary later, which is
 * caught by verifyGitBinary() before each authenticated call.
 */
export function resolveGit(): void {
  // POSIX `which` / Windows `where` — the action runs on Linux, but this repo is
  // developed on Windows, where `which git` throws and takes the whole run with
  // it. `where` may print several matches; the first is the one that would run.
  const lookup = process.platform === "win32" ? "where git" : "which git";
  const whichPath = execSync(lookup, { encoding: "utf-8" }).split(/\r?\n/)[0]?.trim();
  if (!whichPath) throw new Error("git not found on PATH");
  const resolvedPath = realpathSync(whichPath);
  const sha256 = hashFile(resolvedPath);
  gitBinary = { path: resolvedPath, sha256 };
  log.debug(`» git binary: ${resolvedPath} (sha256: ${sha256.slice(0, 12)}...)`);
}

function verifyGitBinary(): string {
  if (!gitBinary) {
    throw new Error("git binary not initialized — call resolveGit() at startup");
  }
  const currentHash = hashFile(gitBinary.path);
  if (currentHash !== gitBinary.sha256) {
    throw new Error(
      `git binary tampered: expected sha256 ${gitBinary.sha256}, got ${currentHash}. ` +
        `path: ${gitBinary.path}`,
    );
  }
  return gitBinary.path;
}

/**
 * the git binary pinned by resolveGit(), re-hashed on every call. for callers
 * that spawn git outside $git() (e.g. after untrusted code has run) and must
 * not re-resolve it from PATH. throws when resolveGit() has not run or the
 * binary no longer matches its startup hash.
 */
export function verifiedGitPath(): string {
  return verifyGitBinary();
}

// --- auth server ---

let authServer: GitAuthServer | undefined;

export function setGitAuthServer(server: GitAuthServer): void {
  authServer = server;
}

/**
 * execute authenticated git command via ASKPASS.
 *
 * subcommand is restricted to "fetch" | "push" — operations that talk to
 * a remote and need credentials. working-tree operations (checkout, merge)
 * use $() from shell.ts which has no token.
 *
 * per call: registers a code with the auth server (valid for the lifetime
 * of this invocation), writes a unique askpass script with port+code baked
 * in, spawns git with GIT_ASKPASS pointing to the script. on completion,
 * revokes the code and deletes the script in finally. multiple sibling
 * askpass calls within one invocation (e.g. git itself + git-lfs pre-push)
 * all see a valid code; replay attempts after finally trip a 409 and the
 * server revokes the underlying github token as a tamper signal.
 *
 * @example
 * await $git("fetch", ["origin", "main"], { token });
 * await $git("push", ["-u", "origin", "feature"], { token });
 */
export async function $git(
  subcommand: SafeGitSubcommand,
  args: string[],
  options: GitAuthOptions,
): Promise<GitResult> {
  const gitPath = verifyGitBinary();

  if (!authServer) {
    throw new Error("git auth server not initialized — call setGitAuthServer() at startup");
  }

  const cwd = options.cwd ?? process.cwd();

  const code = authServer.register(options.token);
  const scriptPath = authServer.writeAskpassScript(code, options.allowedHost);

  // -c flags override local .git/config — defense-in-depth against
  // agent-set config that could spawn subprocesses before ASKPASS runs.
  // a command-line `-c` wins over any value the agent may have written into
  // .git/config (e.g. via the MCP `git config` tool in restricted mode), which
  // is why hook neutralization belongs here and not only at setup.
  const fullArgs = [
    "-c",
    "core.fsmonitor=false",
    "-c",
    "credential.helper=",
    "-c",
    "protocol.file.allow=never",
    "-c",
    "core.sshCommand=ssh",
    // the credential only ever travels over verified TLS. A local config line that
    // turns verification off would let anything on the path read it.
    "-c",
    "http.sslVerify=true",
    // the user and system config are not read (see the env below), and the global one
    // is where actions/checkout records safe.directory, so say it here instead.
    "-c",
    `safe.directory=${cwd}`,
    // neutralize git hooks for this authenticated call unless the caller opted
    // out (shell: enabled). a planted `pre-push`/`pre-receive` would otherwise
    // run in the action process with GIT_ASKPASS set and could exfiltrate the
    // token by invoking the askpass script itself.
    ...(options.disableHooks === false ? [] : ["-c", "core.hooksPath=/dev/null"]),
    subcommand,
    ...args,
  ];

  log.debug(redactSecrets(`git ${fullArgs.join(" ")}`));

  try {
    const result = await spawn({
      cmd: gitPath,
      args: fullArgs,
      cwd,
      env: {
        ...filterEnv(),
        GIT_ASKPASS: scriptPath,
        GIT_TERMINAL_PROMPT: "0",
        // no ~/.gitconfig, XDG or system config (GIT_CONFIG_GLOBAL, _NOSYSTEM), and no
        // env-based config injection (GIT_CONFIG_COUNT=0 for the KEY_n/VALUE_n form,
        // GIT_CONFIG_PARAMETERS="" for the legacy quoted list — independent systems).
        // Those files can run a program or rewrite the remote; see the constant.
        ...GIT_CONFIG_ISOLATION_ENV,
      },
      activityTimeout: 0,
      timeout: options.timeoutMs ?? DEFAULT_GIT_TIMEOUT_MS,
      killGroup: true,
    });

    if (result.stderr.includes("askpass-compromised")) {
      log.info("askpass code was replayed after revoke — token has been revoked");
      throw new Error("git auth failed — askpass code was replayed after revoke, token revoked");
    }

    if (result.exitCode !== 0) {
      const stderr = result.stderr.trim();
      const stdout = result.stdout.trim();
      // stderr is the primary channel for git diagnostics, but in rare cases
      // (e.g. some HTTPS smart-protocol failures) the only useful detail is
      // on stdout — without it the agent / operator sees an empty error.
      // include exit code so we can distinguish e.g. signal-killed (1 with
      // empty output) from a genuine git-level rejection.
      const detail =
        stderr && stdout
          ? `${stderr}\n--- stdout ---\n${stdout}`
          : stderr || stdout || "(no output)";
      // git echoes the remote URL in its diagnostics, and a URL can carry a password
      const message = redactSecrets(
        `git ${subcommand} failed (exit ${result.exitCode}): ${detail}`,
      );
      log.info(message);
      throw new Error(message);
    }

    return {
      stdout: result.stdout.trim(),
      stderr: result.stderr.trim(),
    };
  } finally {
    authServer.revoke(code);
    try {
      unlinkSync(scriptPath);
    } catch {
      // script may already be gone (e.g. tmpdir cleanup raced us)
    }
  }
}

/**
 * shallow-clone unreachable: when an existing local depth is too shallow for
 * git to traverse to the requested ref's ancestry, the remote walk fails with
 * one of these wordings (git emits the full OID via oid_to_hex, so the bound
 * is 40 for SHA-1 or 64 for SHA-256). detecting both lets a single deepen
 * retry recover before the error reaches the agent — see issue #564 for the
 * original `git_fetch` precedent and #656 for the `checkout_pr` follow-up.
 */
const SHALLOW_UNREACHABLE_PATTERNS: RegExp[] = [
  /Could not read [a-f0-9]{40,64}/,
  /remote did not send all necessary objects/,
];

/**
 * large enough to clear the merge base on most real-world PRs without
 * downloading the full history; matches the fallback used by
 * `checkoutPrBranch` when the GitHub compare API is unavailable.
 */
const DEEPEN_RETRY_DEPTH = 1000;

/**
 * authenticated `git fetch` that recovers from shallow-unreachable errors
 * by retrying once with `--deepen=1000`. callers pass the same args they
 * would to `$git("fetch", ...)`; on shallow-unreachable failures in a
 * shallow repo, the second attempt prepends `--deepen=N` and strips any
 * caller-supplied `--depth=` (the two flags are mutually exclusive, and
 * the caller's depth is what got us into this mess).
 *
 * non-shallow-unreachable errors and non-shallow repos rethrow unchanged,
 * so this is safe to wrap any fetch without changing fast-path behavior.
 */
export async function $gitFetchWithDeepen(
  args: string[],
  options: GitAuthOptions,
  label?: string,
): Promise<GitResult> {
  try {
    return await $git("fetch", args, options);
  } catch (err) {
    const msg = errorMessage(err);
    const isShallowUnreachable = SHALLOW_UNREACHABLE_PATTERNS.some((p) => p.test(msg));
    if (!isShallowUnreachable) throw err;
    // in the same directory and with the same pinned binary and isolated config as
    // the fetch that just failed, not whatever `git` the process cwd and PATH give.
    const cwd = options.cwd ?? process.cwd();
    const isShallow =
      $(
        verifiedGitPath(),
        ["-c", `safe.directory=${cwd}`, "rev-parse", "--is-shallow-repository"],
        { log: false, cwd, env: { ...GIT_CONFIG_ISOLATION_ENV } },
      ).trim() === "true";
    if (!isShallow) throw err;
    log.info(
      `» ${label ?? "git fetch"} hit shallow-unreachable error, retrying with --deepen=${DEEPEN_RETRY_DEPTH}`,
    );
    // both spellings: `--depth=N` and `--depth N` (the value is its own argument)
    const retryArgs: string[] = [];
    for (let i = 0; i < args.length; i++) {
      const a = args[i]!;
      if (a === "--depth") i++;
      else if (!a.startsWith("--depth=")) retryArgs.push(a);
    }
    return await $git("fetch", [`--deepen=${DEEPEN_RETRY_DEPTH}`, ...retryArgs], options);
  }
}
