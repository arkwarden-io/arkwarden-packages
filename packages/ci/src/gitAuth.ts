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

import { execFileSync, execSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, readFileSync, readlinkSync, realpathSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { errorMessage } from "@arkwarden/core/errors";
import { log, neutraliseRunnerCommands } from "@arkwarden/core/logger";
import { redactSecrets } from "@arkwarden/core/redact";
import { filterEnv } from "@arkwarden/core/secrets";
import {
  $async,
  configHooksOff,
  GIT_CONFIG_HOOK_KEYS,
  GIT_CONFIG_ISOLATION_ENV,
  GIT_PROGRAM_PINS,
  gitRepositoryRoot,
  withGitConfig,
} from "@arkwarden/sandbox/shell";
import { spawn } from "@arkwarden/sandbox/subprocess";
import { defaultGitHost, type GitAuthServer } from "./gitAuthServer.ts";

type SafeGitSubcommand = "fetch" | "push";

/** `-c http.https://<host>/.sslVerify=true`: the same pin, in the scope a URL-scoped key would win in. */
function hostScopedSslVerify(allowedHost: string | undefined): string[] {
  let host: string;
  try {
    host = new URL(`https://${allowedHost ?? defaultGitHost()}`).host;
  } catch {
    return []; // a host git could not be asked for either: the plain pin stays
  }
  return ["-c", `http.https://${host}/.sslVerify=true`];
}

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
  // network settings that would normally come from the user or system git config, which this
  // call does not read: pass the ones the host needs (a corporate proxy, a private CA bundle).
  // Only these keys are accepted, and each value is a single line. Take them from the
  // action's own trusted configuration, never from a file an agent can write: a proxy plus a
  // CA of its choosing is a way to read the token off the wire.
  gitConfig?: Partial<Record<GitNetworkConfigKey, string>>;
  // wall-clock cap for the git process in ms (default 30 minutes). A remote that
  // accepts the connection and then stalls would otherwise hold the run, with the
  // askpass code live, until the job limit. Raise it for very large pushes.
  timeoutMs?: number;
};

/** The `git config` keys a caller may pass through `GitAuthOptions.gitConfig`. */
const GIT_NETWORK_CONFIG_KEYS = [
  "http.proxy",
  "http.proxyAuthMethod",
  "http.sslCAInfo",
  "http.sslCAPath",
  "http.proxySSLCAInfo",
] as const;
type GitNetworkConfigKey = (typeof GIT_NETWORK_CONFIG_KEYS)[number];

/**
 * Proxy and CA settings git (through libcurl) reads from the environment. `filterEnv()` drops
 * them, and the user and system config that usually carries the same settings is not read
 * either, so a runner behind a proxy or a private CA could not fetch at all. They come from
 * the action's own environment, which the agent cannot change, and are passed on by name;
 * `http.sslVerify=true` is still pinned on the command line.
 */
const GIT_NETWORK_ENV_NAMES = [
  "HTTPS_PROXY",
  "HTTP_PROXY",
  "ALL_PROXY",
  "NO_PROXY",
  "https_proxy",
  "http_proxy",
  "all_proxy",
  "no_proxy",
  "GIT_SSL_CAINFO",
  "GIT_SSL_CAPATH",
  "GIT_PROXY_SSL_CAINFO",
  "SSL_CERT_FILE",
  "SSL_CERT_DIR",
  "CURL_CA_BUNDLE",
] as const;

function gitNetworkEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const name of GIT_NETWORK_ENV_NAMES) {
    const value = process.env[name];
    if (value) env[name] = value;
  }
  return env;
}

/**
 * The proxy git itself would take from the environment for an https remote: `https_proxy`
 * over `HTTPS_PROXY`, then `all_proxy` over `ALL_PROXY` (lower case wins, as in git and
 * curl), or none.
 */
function environmentProxy(): string {
  const env = gitNetworkEnv();
  return env.https_proxy ?? env.HTTPS_PROXY ?? env.all_proxy ?? env.ALL_PROXY ?? "";
}

/**
 * `-c` pins for every network key a repository-local config could set to read the token off
 * the wire: a proxy of its choosing plus a CA that proxy can mint certificates from. The
 * values are the trusted ones (the caller's `gitConfig`, else the environment, else git's
 * defaults), so pinning changes nothing for a runner that configured none of this.
 *
 * - `http.proxy` is pinned to the proxy the environment names, or to the empty string, which
 *   git reads as "no proxy". Pinning it is not optional: an empty value would also switch an
 *   environment proxy off, so the environment's own value is restated.
 * - `remote.<name>.proxy` beats `http.proxy` wherever each is set, command line included,
 *   so it is pinned to the same value for every remote the repository's config defines.
 * - `http.sslCAInfo` and `http.sslCAPath` take `:(optional)` with no path, which git (2.52
 *   and later) reads as "unset", restoring the default trust store. An empty value would not:
 *   it names a CA file "" and fails every TLS connection. Older git reads the value as a
 *   literal missing path and fails closed. `GIT_SSL_CAINFO` and `GIT_SSL_CAPATH` in the
 *   environment still win over both, as they win over any config.
 * - `http.proxySSLCAInfo` is not a path key, so it is pinned empty. It only matters for an
 *   https:// proxy; one of those needs its CA passed in `gitConfig` or `GIT_PROXY_SSL_CAINFO`.
 * - `http.proxyAuthMethod` and `remote.<name>.proxyAuthMethod` are pinned to `anyauth`,
 *   git's default.
 *
 * They go before the caller's `gitConfig` flags, so a value the caller passes wins.
 */
function networkPins(config: GitAuthOptions["gitConfig"], remotes: readonly string[]): string[] {
  const proxy = config?.["http.proxy"] ?? environmentProxy();
  const authMethod = config?.["http.proxyAuthMethod"] ?? "anyauth";
  const pins = [
    "-c",
    `http.proxy=${proxy}`,
    "-c",
    `http.proxyAuthMethod=${authMethod}`,
    "-c",
    "http.sslCAInfo=:(optional)",
    "-c",
    "http.sslCAPath=:(optional)",
    "-c",
    "http.proxySSLCAInfo=",
  ];
  for (const name of remotes) {
    pins.push("-c", `remote.${name}.proxy=${proxy}`);
    pins.push("-c", `remote.${name}.proxyAuthMethod=${authMethod}`);
  }
  return pins;
}

/**
 * The `http.*` variables that decide where the token goes and what it is sent over. Each
 * can be scoped to a URL (`http.<url>.<variable>`), and git ranks a longer URL scope above a
 * shorter one wherever each was set, command line included, so a `-c` pin cannot beat a
 * repository-local key scoped to a longer path on the same host.
 */
const URL_SCOPABLE_NETWORK_VARIABLES = [
  "proxy",
  "proxyauthmethod",
  "proxysslcert",
  "proxysslkey",
  "proxysslcainfo",
  "sslcainfo",
  "sslcapath",
  "sslverify",
  "sslcert",
  "sslkey",
  "sslbackend",
  "curloptresolve",
] as const;

/** the ones `networkPins` and the `sslVerify` pin already restate for the unscoped form. */
const PINNED_UNSCOPED_VARIABLES: ReadonlySet<string> = new Set([
  "proxy",
  "proxyauthmethod",
  "proxysslcainfo",
  "sslcainfo",
  "sslcapath",
  "sslverify",
]);

/** what one read of the repository's config yields for `$git()`. */
type RepositoryNetworkConfig = {
  /** the names of the remotes the config defines */
  remotes: string[];
  /** the `http.*` keys in the repository-local (and worktree) config that name a network variable */
  httpKeys: string[];
  /** the keys that declare a `hook.<name>` in that config */
  hookKeys: string[];
};

/**
 * The remotes the repository's own config defines (by any of the keys that make one, or set
 * its proxy) and its `http.*` network keys, read by the pinned git with the same isolation as
 * the call itself: the user and system config are off, so what comes back is the repository's
 * (`.git/config`, `config.worktree` and anything they include). Throws when git cannot read
 * the config, or when a remote name could not be pinned on a `-c` flag, so a remote whose
 * proxy cannot be neutralised stops the call rather than slipping past.
 */
function readRepositoryNetworkConfig(
  gitPath: string,
  cwd: string,
  root: string,
): RepositoryNetworkConfig {
  let out: string;
  try {
    out = execFileSync(
      gitPath,
      [
        ...GIT_PROGRAM_PINS,
        "-c",
        `safe.directory=${root}`,
        "config",
        "--includes",
        "-z",
        "--name-only",
        "--get-regexp",
        `${GIT_CONFIG_HOOK_KEYS}|^(remote\\..*\\.(url|pushurl|proxy|proxyauthmethod)|http\\.(.*\\.)?(${URL_SCOPABLE_NETWORK_VARIABLES.join("|")}))$`,
      ],
      {
        cwd,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        env: { ...filterEnv(), ...GIT_CONFIG_ISOLATION_ENV },
        // a git that hangs here would freeze the host's event loop: this call is synchronous
        timeout: 10_000,
      },
    );
  } catch (err) {
    // exit 1: no key matched, so there is nothing to pin or refuse
    if ((err as { status?: number }).status === 1)
      return { remotes: [], httpKeys: [], hookKeys: [] };
    throw new Error(
      `$git: could not read the repository's remotes and network settings: ${errorMessage(err)}`,
    );
  }
  const remotes = new Set<string>();
  const httpKeys: string[] = [];
  const hookKeys: string[] = [];
  for (const key of (out ?? "").split("\0")) {
    if (!key) continue;
    if (key.startsWith("hook.")) {
      hookKeys.push(key);
      continue;
    }
    if (key.toLowerCase().startsWith("http.")) {
      httpKeys.push(key);
      continue;
    }
    const name = key.slice("remote.".length, key.lastIndexOf("."));
    if (/[=\r\n\0]/.test(name))
      throw new Error(`$git: remote name ${JSON.stringify(name)} cannot be pinned safely`);
    remotes.add(name);
  }
  return { remotes: [...remotes], httpKeys, hookKeys };
}

/** whether a `http.<scope>` URL pattern could match some https URL on `host` (any path, port or user). */
function scopeMayApplyToHost(scope: string, host: string | undefined): boolean {
  const m =
    /^([a-z][a-z0-9+.-]*):\/\/(?:[^/@]*@)?(\[[^\]]*\]|[^/:]*)(?::[^/]*)?(?:[/?#].*)?$/i.exec(scope);
  // not a URL git can match against: refuse rather than guess
  if (!m || host === undefined) return true;
  if (m[1]?.toLowerCase() !== "https") return false;
  const pattern = (m[2] ?? "").toLowerCase();
  if (!pattern.includes("*")) return pattern === host;
  const wildcard = pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
  return new RegExp(`^${wildcard}$`).test(host);
}

/**
 * Throws when the repository's own config sets a network variable that git would apply to the
 * authenticated host and that a `-c` pin cannot override, naming the keys: a `http.<url>.*`
 * whose URL covers the host (git ranks the longer scope first, so no scope the pins could use
 * beats it), or an unscoped variable the pins do not restate (a client certificate or key, the
 * TLS backend, a host-to-address override). Unscoped keys the pins restate stay allowed, and so
 * do keys scoped to another host. The remote's path is not known here, so a scope on any path of
 * the host counts. Checked before a code is registered or a script written.
 */
function refuseRepositoryNetworkOverrides(
  httpKeys: readonly string[],
  allowedHost: string | undefined,
): void {
  let host: string | undefined;
  try {
    host = new URL(`https://${allowedHost ?? defaultGitHost()}`).hostname.toLowerCase();
  } catch {
    host = undefined;
  }
  const refused = httpKeys.filter((key) => {
    const rest = key.slice("http.".length);
    const dot = rest.lastIndexOf(".");
    const variable = rest.slice(dot + 1).toLowerCase();
    if (dot < 0) return !PINNED_UNSCOPED_VARIABLES.has(variable);
    return scopeMayApplyToHost(rest.slice(0, dot), host);
  });
  if (refused.length > 0)
    throw new Error(
      `$git: refusing to send the token: the repository's config sets ${refused.join(", ")}, which git would apply to ${host ?? "the remote"} ahead of the pinned network settings. Remove the key(s) from .git/config`,
    );
}

/** `-c key=value` pairs for the accepted network keys; throws on any other key or a multi-line value. */
function gitConfigArgs(config: GitAuthOptions["gitConfig"]): string[] {
  const args: string[] = [];
  for (const [key, value] of Object.entries(config ?? {})) {
    if (!(GIT_NETWORK_CONFIG_KEYS as readonly string[]).includes(key))
      throw new Error(
        `$git: gitConfig key '${key}' is not one of ${GIT_NETWORK_CONFIG_KEYS.join(", ")}`,
      );
    if (value === undefined) continue;
    if (/[\r\n\0]/.test(value))
      throw new Error(`$git: gitConfig value for '${key}' must be one line`);
    args.push("-c", `${key}=${value}`);
  }
  return args;
}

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

/**
 * a program git executes by the path it builds under `--exec-path`, pinned as that path
 * leads to its contents: the entry itself, the link it is when it is one, and the file
 * the whole chain ends at.
 */
type PinnedHelper = {
  /** the path git runs (`<exec-path>/git-remote-https`), NOT resolved */
  path: string;
  /** the entry's device and inode, and for a symlink its size and times too (they only move when it is replaced) */
  identity: string;
  /** what the entry links to, when it is a symlink */
  linkTarget: string | undefined;
  /** where the path resolves to, and the hash of the file there */
  resolved: string;
  sha256: string;
};

let gitBinary: GitBinaryInfo | undefined;
/** the helpers `git` executes to talk to a remote; see GIT_REMOTE_HELPERS. */
let gitHelpers: PinnedHelper[] = [];

/**
 * the programs a `fetch` or `push` over https runs besides `git` itself, looked up in
 * `git --exec-path`. `git-remote-https` is the one that opens the connection and so
 * handles the credential. `.exe` is the Windows spelling. A helper that is absent is not
 * pinned (a build without libcurl has none, and then it cannot send a credential either).
 */
const GIT_REMOTE_HELPERS = ["git-remote-https", "git-remote-http"] as const;

function hashFile(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

/**
 * what one directory entry is, for telling a replaced one from the one that was pinned.
 * the device and inode move when an entry is replaced (rename-over, unlink and recreate).
 * a symlink's size and times are added: they only change when it is rewritten, whereas a
 * regular file's times move for benign reasons (a `touch`, a chmod), and its contents are
 * covered by the hash.
 *
 * the hash is recomputed on every call, not cached against these values: a file replaced
 * and rewritten within one timestamp tick, or one whose times were set back, keeps the
 * values it had, so they cannot stand in for reading the bytes.
 */
function identityOf(path: string): { identity: string; isLink: boolean } {
  const s = lstatSync(path, { bigint: true });
  const isLink = s.isSymbolicLink();
  const base = `${s.dev}:${s.ino}`;
  return {
    identity: isLink ? `${base}:${s.size}:${s.mtimeNs}:${s.ctimeNs}` : base,
    isLink,
  };
}

/** pin the entry git would run at `path`, which may be a link: see PinnedHelper. */
function pinHelper(path: string): PinnedHelper {
  const { identity, isLink } = identityOf(path);
  const resolved = realpathSync(path);
  return {
    path,
    identity,
    linkTarget: isLink ? readlinkSync(path) : undefined,
    resolved,
    sha256: hashFile(resolved),
  };
}

/**
 * throws when what git would run at `helper.path` is no longer what was pinned: another
 * entry at the path (replaced file or link), a symlink pointing somewhere else, the chain
 * resolving to another file, or other bytes in that file, including behind a link that has
 * not changed.
 */
function verifyHelper(helper: PinnedHelper): void {
  const refusal = (why: string): Error =>
    new Error(`git helper tampered: ${why}. path: ${helper.path}`);
  let now: PinnedHelper;
  try {
    now = pinHelper(helper.path);
  } catch (err) {
    throw refusal(`it can no longer be read (${errorMessage(err)})`);
  }
  if (now.identity !== helper.identity) throw refusal("the entry was replaced");
  if (now.linkTarget !== helper.linkTarget) {
    throw refusal(`the link pointed to ${helper.linkTarget}, now ${now.linkTarget}`);
  }
  if (now.resolved !== helper.resolved) {
    throw refusal(`it resolved to ${helper.resolved}, now ${now.resolved}`);
  }
  if (now.sha256 !== helper.sha256) {
    throw refusal(`expected sha256 ${helper.sha256}, got ${now.sha256}`);
  }
}

/**
 * the `git-remote-*` helpers under `git --exec-path`, pinned by the path git runs (not the
 * resolved one, so a link that is repointed is seen); none when they cannot be found.
 */
function pinRemoteHelpers(gitPath: string): PinnedHelper[] {
  let execPath: string;
  try {
    // the environment git is later run with, which has no GIT_EXEC_PATH to point it elsewhere
    execPath = execFileSync(gitPath, ["--exec-path"], {
      encoding: "utf-8",
      env: filterEnv(),
    }).trim();
  } catch (err) {
    log.info(`» git remote helpers not pinned: ${errorMessage(err)}`);
    return [];
  }
  if (!execPath) return [];
  const pinned: PinnedHelper[] = [];
  for (const name of GIT_REMOTE_HELPERS) {
    for (const candidate of [name, `${name}.exe`]) {
      try {
        pinned.push(pinHelper(join(execPath, candidate)));
        break;
      } catch {
        // not installed under this spelling
      }
    }
  }
  return pinned;
}

/**
 * resolve and fingerprint the git binary, and the helpers it runs to reach a remote
 * (`git-remote-https`, `git-remote-http`). must be called once at startup
 * (in main()) before any agent code runs, so the paths and hashes reflect
 * the untampered binaries.
 *
 * resolves symlinks via realpath so the hash is of the actual binary.
 * a malicious agent with sudo could replace one later, which is
 * caught by verifyGitBinary() before each authenticated call.
 *
 * not covered: the shared libraries these link against (libcurl, libssl), `ssh`, hooks
 * and the other programs under the exec path (`git-lfs` when it is installed there). A
 * change to those needs the same privilege as one to the files above, and hashing every
 * file git might start costs far more than it protects.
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
  gitHelpers = pinRemoteHelpers(resolvedPath);
  log.debug(
    `» git binary: ${resolvedPath} (sha256: ${sha256.slice(0, 12)}...), ` +
      `${gitHelpers.length} remote helper(s) pinned`,
  );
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
  for (const helper of gitHelpers) verifyHelper(helper);
  return gitBinary.path;
}

/**
 * the git binary pinned by resolveGit(), re-hashed on every call along with the remote
 * helpers. for callers that spawn git outside $git() (e.g. after untrusted code has run)
 * and must not re-resolve it from PATH. throws when resolveGit() has not run or the
 * binary, or a remote helper, no longer matches what was pinned.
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
  const root = gitRepositoryRoot(cwd);
  // validated before a code is registered or a script written, so a bad option leaks neither
  const networkConfig = gitConfigArgs(options.gitConfig);
  const repositoryConfig = readRepositoryNetworkConfig(gitPath, cwd, root);
  refuseRepositoryNetworkOverrides(repositoryConfig.httpKeys, options.allowedHost);
  const pinnedNetwork = networkPins(options.gitConfig, repositoryConfig.remotes);

  const code = authServer.register(options.token);
  let scriptPath: string;
  try {
    scriptPath = authServer.writeAskpassScript(code, options.allowedHost);
  } catch (err) {
    // no script was handed out, so nothing will ever revoke this code: do it here
    authServer.revoke(code);
    throw err;
  }

  // -c flags override local .git/config — defense-in-depth against
  // agent-set config that could spawn subprocesses before ASKPASS runs.
  // a command-line `-c` wins over any value the agent may have written into
  // .git/config (e.g. via the MCP `git config` tool in restricted mode), which
  // is why hook neutralization belongs here and not only at setup.
  const fullArgs = [
    // the shared list of keys that make git run a program (fsmonitor, credential helper,
    // ssh command, signing programs, editors, alternate refs, protocol.ext/file/git), so
    // this call, which holds the askpass script, is pinned as hard as `gitExec`. The
    // child env switches `core.gitProxy` off (see `GIT_CONFIG_ISOLATION_ENV`).
    ...GIT_PROGRAM_PINS,
    // the credential only ever travels over verified TLS. A local config line that
    // turns verification off would let anything on the path read it. git prefers a key
    // scoped to a URL over the plain one wherever each was set, so the host-scoped key is
    // pinned too; a repository-local key scoped to a longer path on that host is still more
    // specific than either, which is why the writes to `.git/config` are denied as well.
    "-c",
    "http.sslVerify=true",
    ...hostScopedSslVerify(options.allowedHost),
    // the user and system config are not read (see the env below), and the global one
    // is where actions/checkout records safe.directory, so say it here instead.
    "-c",
    `safe.directory=${root}`,
    // a proxy and CA the repository's own config names would see the token in clear; the
    // trusted values are restated so a local line cannot win (see networkPins)
    ...pinnedNetwork,
    ...networkConfig,
    // neutralize git hooks for this authenticated call unless the caller opted
    // out (shell: enabled). a planted `pre-push`/`pre-receive` would otherwise
    // run in the action process with GIT_ASKPASS set and could exfiltrate the
    // token by invoking the askpass script itself.
    ...(options.disableHooks === false ? [] : ["-c", "core.hooksPath=/dev/null"]),
    subcommand,
    // a submodule's own config is not read above, so its hooks and proxy would be in force
    // beside the token; `submodule.<name>.*` settings lose only to the flag itself
    "--no-recurse-submodules",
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
        ...gitNetworkEnv(),
        GIT_ASKPASS: scriptPath,
        GIT_TERMINAL_PROMPT: "0",
        // no ~/.gitconfig, XDG or system config (GIT_CONFIG_GLOBAL, _NOSYSTEM), and no
        // env-based config injection (GIT_CONFIG_COUNT=0 for the KEY_n/VALUE_n form,
        // GIT_CONFIG_PARAMETERS="" for the legacy quoted list — independent systems).
        // Those files can run a program or rewrite the remote; see the constant.
        // a hook the config declares is not under core.hooksPath: each is switched off by name
        ...withGitConfig(
          { ...GIT_CONFIG_ISOLATION_ENV },
          options.disableHooks === false ? {} : configHooksOff(repositoryConfig.hookKeys),
        ),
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
      // and the child's own output: a line of it that starts `::` is a runner command
      const message = neutraliseRunnerCommands(
        redactSecrets(`git ${subcommand} failed (exit ${result.exitCode}): ${detail}`),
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
    // async like the fetch around it: a hung git here must not block the host's event loop
    const isShallow =
      (
        await $async(
          verifiedGitPath(),
          [
            "-c",
            `safe.directory=${gitRepositoryRoot(cwd)}`,
            "rev-parse",
            "--is-shallow-repository",
          ],
          { log: false, cwd, env: { ...GIT_CONFIG_ISOLATION_ENV } },
        )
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
