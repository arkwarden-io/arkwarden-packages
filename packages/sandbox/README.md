# @arkwarden/sandbox

Process supervision and path-safety primitives for running untrusted or long-lived commands: bounded `spawn` with wall-clock and idle timeouts, a safe shell helper, workspace path confinement, a glob matcher for allow and deny lists, and a namespace runner that seals what an untrusted command must not change and holds its network to an allow-list.

## Install

```sh
npm install @arkwarden/sandbox
```

Requires Node.js 24 or later. The package is ESM only and ships its own TypeScript declarations. It depends on `@arkwarden/core`, which supplies its logger and environment filtering.

## Entry points

There is no root import. Import each module by its subpath, for example `@arkwarden/sandbox/subprocess`.

| Subpath | Provides |
| --- | --- |
| `@arkwarden/sandbox/subprocess` | `spawn`, a supervised child process with timeouts, output caps and process-group kill. |
| `@arkwarden/sandbox/shell` | `$` and `$async`, safe command runners that filter secrets from the environment, and the git pins `gitExec` builds on. |
| `@arkwarden/sandbox/gitExec` | `createGitExec`, the host's own git: no user or system configuration, no program the repository's configuration names (hooks, those declared as `hook.<name>` included, fsmonitor, per-name filter, diff and merge drivers), https only. |
| `@arkwarden/sandbox/activity` | The default idle-timeout constants used by `spawn`. |
| `@arkwarden/sandbox/exitHandler` | Registration of handlers that run on `SIGINT` and `SIGTERM`. |
| `@arkwarden/sandbox/glob` | A small glob compiler and allow-list and deny-list checks for relative paths. |
| `@arkwarden/sandbox/pathSafety` | `resolveWithinCwd`, which confines a user-supplied path to a workspace, and `openWithinCwd`, which opens a file without following a swapped link. |
| `@arkwarden/sandbox/writePolicy` | The record a write-gate script reads and an in-place publisher for it. |
| `@arkwarden/sandbox/writeGateSource` | Dependency-free source text of the helpers a standalone write-gate script embeds. |
| `@arkwarden/sandbox/nativeFsDenies` | Deny-rule tables for the permission formats of Claude Code and OpenCode that protect `.git` internals and credential files. |
| `@arkwarden/sandbox/host` | `setSandboxHost`, the one place a host gives the sandbox what only it knows: its run's temp dir, the paths to seal or hide, the credential variables its own tools read and its wording. |
| `@arkwarden/sandbox/runner` | `runSandboxed`, `runSandboxedOfflineSync` and `startBackground`: a command in its own PID, mount and (in CI) network namespace, with the git directories, tool installs and host paths sealed read-only and credential files hidden. |
| `@arkwarden/sandbox/seal` | The shell fragments the runner builds a launch from: read-only seals that refuse to start the command when one does not take, tmpfs covers, the private home. |
| `@arkwarden/sandbox/network` | The shell's network: the allow-list policy, the egress proxies a command reaches through a relay in its namespace, and what they refused. |
| `@arkwarden/sandbox/egressProxy` | `startEgressProxy`, a CONNECT proxy on a unix socket that tunnels only to allow-listed hosts with public addresses. |
| `@arkwarden/sandbox/allowList` | The `ShellNetworkPolicy` type and the parsing and validation of allow-list hosts. |
| `@arkwarden/sandbox/shellEnv` | `shellEnv`, the environment of a sandboxed command, with every credential stripped whatever the allow-list says. |
| `@arkwarden/sandbox/workspaceCredentials` | `credentialCover`, which finds credential files in the workspaces and in the paths the environment points at, and hides them from a launch. |
| `@arkwarden/sandbox/home` | The sandboxed shell's own home directory and the environment that points at it. |
| `@arkwarden/sandbox/trustedBinary` | `trustedBinary` and `findTrustedBinary`, which resolve a program only from root-owned system directories; `requireTrustedBinary`, which throws when there is none; and `findBinaryOutsideRoots`, the first copy on `PATH` outside directories a sandboxed command can write. |

## Usage

Run a command with a wall-clock limit and an idle limit, and tell the two failures apart:

```ts
import { spawn, SpawnTimeoutError } from "@arkwarden/sandbox/subprocess";

try {
  const result = await spawn({
    cmd: "npm",
    args: ["test"],
    cwd: "/work/project",
    timeout: 10 * 60_000,
    activityTimeout: 2 * 60_000,
    killGroup: true,
  });
  console.log(result.exitCode, result.durationMs);
  console.log(result.stdout);
} catch (error) {
  if (error instanceof SpawnTimeoutError) {
    console.error(error.code, error.stderr);
  } else {
    throw error;
  }
}
```

Confine paths from an untrusted source to a workspace and check them against globs:

```ts
import { isPathAllowed } from "@arkwarden/sandbox/glob";
import { resolveWithinCwd } from "@arkwarden/sandbox/pathSafety";
import { $ } from "@arkwarden/sandbox/shell";

const workspace = "/work/project";

const file = resolveWithinCwd(workspace, "modules/app/main.tf"); // throws if it escapes
console.log(isPathAllowed("modules/app/main.tf", ["modules/**", "*.tf"])); // true

const head = $("git", ["rev-parse", "HEAD"], { cwd: workspace });
console.log(file, head);
```

## API reference

`subprocess`

- `spawn(options)` runs a child process and resolves with `{ stdout, stderr, exitCode, durationMs }`. Options include `cmd`, `args`, `env`, `cwd`, `input`, `timeout`, `activityTimeout`, `stderrIsActivity`, `abortSignal`, `killGroup`, `killGraceMs`, `onStdout`, `onStderr`, `retain` and `maxRetainedBytes`.
- `SpawnTimeoutError` is thrown for a wall-clock or idle timeout. Its `code` is `SPAWN_TIMEOUT_CODE` or `SPAWN_ACTIVITY_TIMEOUT_CODE`, and it carries the retained `stdout` and `stderr`.
- `TailBuffer` is a bounded string accumulator that keeps the tail of what is appended.
- `trackChild`, `untrackChild` and `killTrackedChildren` manage the set of children killed when the process exits.
- `DEFAULT_MAX_RETAINED_BYTES` is the 8 MiB cap on retained output per stream.

`shell`

- `$(cmd, args, options?)` runs a command synchronously and returns trimmed stdout.
- `$async(cmd, args, options?)` is the same without blocking the event loop.
- `gitExec(args, options?)` and `gitExecAsync(args, options?)` run git with user and system configuration switched off. Deprecated: use `createGitExec` from `gitExec`, which also neutralises the per-name drivers and the transports.
- `gitRepositoryRoot(cwd)` finds the repository root without running git.
- `GIT_CONFIG_ISOLATION_ENV`, `GIT_PROGRAM_PINS` (the `-c` pins for keys that make git run a program, without `core.hooksPath`), `DEFAULT_TIMEOUT_MS` and `DEFAULT_MAX_BUFFER` are the defaults they use.

`gitExec`

- `createGitExec({ program })` returns `{ gitExec, gitExecAsync, repositoryDriverConfig }` bound to the host's git. `program()` is asked at each call for the executable to run (an absolute path from a directory the run's shell cannot write, on a CI run), and may throw to refuse the call.
- `gitExec(args, options?)` and `gitExecAsync(args, options?)` run git with no user, system or environment configuration, the program keys pinned (`GIT_PROGRAM_CONFIG`), every per-name driver the repository defines neutralised, every `hook.<name>` it declares switched off (read where `-C`, `--git-dir` or `--work-tree` send git, checked-out submodules included; if git cannot read it, the call does not run and is reported as a failed command), `--no-ext-diff --no-textconv` on `diff`, `log` and `show`, and `GIT_TRANSPORT_ENV` (https only, no proxy program). `options.config` sets keys for the call, under the pinned ones; `options.env` goes on top.
- `repositoryDriverConfig(cwd?, env?)` is the driver neutralisation alone, for a caller that spawns git itself. Pass the `env` that call adds. It throws when git cannot read the configuration.
- `isolatedGitEnv({ env?, config? })` is the environment of one isolated call: `GIT_ISOLATION_ENV`, `safe.directory=*` and `config` as `GIT_CONFIG_*` entries, then `env`. The runner's own `git rev-parse` uses it.

`exitHandler`

- `onExitSignal(handler)` runs `handler` on `SIGINT` or `SIGTERM` and returns a function that removes it.
- `exitWithSignal(signal)` exits with the conventional status for that signal.

`activity`

- `DEFAULT_ACTIVITY_TIMEOUT_MS` (`0`, disabled) and `DEFAULT_ACTIVITY_CHECK_INTERVAL_MS` (5000).

`glob`

- `globToRegex(glob)` compiles `**`, `*` and `?` to an anchored `RegExp`.
- `isPathAllowed(path, globs)` is case-sensitive.
- `validateGlob(glob)` returns an error message or `null`.


`pathSafety`

- `resolveWithinCwd(cwd, userPath)` returns the resolved real path (symlinks followed) inside `cwd`, or throws.
- `openWithinCwd(cwd, userPath)` opens an existing regular file inside `cwd` for reading and returns the descriptor. It refuses a final-component symlink, including one that points to another file inside `cwd`.

`writePolicy`

- `WritePolicy` is the record shape: `mode`, `root`, `allowed`, `protected` and `vendored` globs.
- `writePolicyPath(tmpdir, filename)` gives its location.
- `seedWritePolicy(tmpdir, filename)` creates the file, holding the no-restriction record. Call it before any sandboxed command starts, so every shell launch can seal the file read-only.
- `publishWritePolicy({ tmpdir, filename, buildPolicy })` writes it in place into that file: opened without following a link or blocking on a FIFO, and checked through the descriptor to be a regular file with a single link. It never renames a staging file over it.

`writeGateSource`

- `WRITE_GATE_HELPERS_SOURCE` is the helper source to embed in a gate script. Its policy reader refuses every write when the policy path is not a regular single-link file, and never opens a FIFO.

`nativeFsDenies`

- `GIT_NATIVE_WRITE_DENY_CLAUDE`, `GIT_NATIVE_READ_DENY_CLAUDE`, `GIT_NATIVE_WRITE_DENY_OPENCODE` and `GIT_NATIVE_READ_DENY_OPENCODE` are the tables. `runnerHomeReadDenyClaude` and `GIT_NATIVE_READ_DENY_OPENCODE` also deny the runner registration files and the well-known credential file names the shell hides, wherever they are.
- `harnessTmpdirWriteDenyClaude`, `harnessPrivateDirDenyClaude`, `runnerHomeWriteDenyClaude`, `runnerHomeReadDenyClaude` and `runnerWorkDirWriteDenyClaude` build deny lists from a directory you supply. `runnerWorkDirWriteDenyClaude(runnerTemp, runnerToolCache?)` also takes `RUNNER_TOOL_CACHE`, which on hosted runners is not beside `_temp`.

`host`, `runner` and the rest of the sandbox

- Call `setSandboxHost(host)` once before any sandboxed command. `host` names `label`, `tempDir()` and `credentialEnv` (`{ names, pointers }`: the variables its own tools authenticate with, and those that hold the path of a credential file), and may name `requireTempDir`, `dataDirs`, `sealedPaths(tempDir)`, `hiddenPaths(tempDir)`, `homeCredentialPaths` (the credential directories and files its own tools keep in the runner's home), `runnerCredentialFiles`, `networkOptOutHint` and the network's message hooks. A launch, the shell's home, its environment and a proxy all throw until a host is set. A second, different host throws and the first stays (setting the same object again does nothing); `resetSandboxHost` is for tests only.
- What the host names only adds. Every launch hides the generic credential files itself (what `CREDENTIAL_POINTER_VARS` point at, Terraform's included; `gha-creds-*.json` and the other well-known names in the workspaces; the credential directories and files under the runner's home, and the runner's own registration files `.runner`, `.credentials` and `.credentials_rsaparams`, found in its install directory from `RUNNER_TEMP`, `RUNNER_WORKSPACE`, `RUNNER_TOOL_CACHE` and `GITHUB_WORKSPACE`, from where the runner's own `node` lives and from the `actions-runner*` and `runners/<version>` directories of the home), then the host's pointers, `homeCredentialPaths` and `runnerCredentialFiles` (absolute paths of further credential files, for a runner kept where none of that finds it) on top. A registration file inside a checkout or the run's temp dir is left alone. An ssh-agent socket (the one `SSH_AUTH_SOCK` names, and those where ssh-agent makes them) is covered too. `RUNNER_TOOL_CACHE`, and the installs that links in PATH directories point at (with the directories holding links on the way, unless one is shared, the home or holds a workspace), are read-only in the sandbox, so a command cannot install into them.
- `configureShellNetwork(policy)` sets the allow-list. Until it is called nothing is allowed; `{ mode: "open" }` is the only way to run with the runner's network. Call it before the first command: once the proxy has started, a different list throws instead of being ignored.
- `runSandboxed({ command, env, cwd, timeout })` resolves with the exit code and the output (its tail past `captureLimit`), and `capOutput` cuts that to what a reader is shown, saving the rest under the temp dir; build `env` with `shellEnv(mode)`, which drops every CI-host and registry credential, every credential pointer and the installed host's `credentialEnv` names: the same list the launch's credential cover is made from, so a host names a pointer once. `startBackground` and `killBackground` run a long-lived command in the same sandbox.
- In CI a command is refused when the runner has no sandbox (none as root, either), and when it cannot be given its own network namespace unless the policy is `open`. Outside CI there is no sandbox and the command runs directly. A run is CI when `CI=true`, `GITHUB_ACTIONS`, `TF_BUILD` or `GITLAB_CI` says so; on another service (Jenkins, CodeBuild, TeamCity and the like) set `CI=true`, or the commands run unsandboxed and a warning names the marker that was seen.
- `requireSandbox: true` on the host makes the sandbox mandatory: it is applied wherever it can be, on a CI the sandbox does not recognise and outside CI alike, and a command (foreground, background or the blocking offline run) is refused with an error that names the option whenever the runner cannot sandbox it, rather than run unsandboxed. It is off by default, so the warning above is what an unrecognised CI gets unless a host opts in. The package reads no environment variable of its own for it (a host product's names are its own): the host reads the workflow input or variable it chooses (`ARKWARDEN_REQUIRE_SANDBOX=1` in Arkwarden's actions) and passes a boolean, and anything that is not `true` or `false` refuses `setSandboxHost`. Call `sandboxMode()` first to learn `unavailable` without starting anything.
- Under `sudo unshare` the command's environment is not given to the root-side launcher as arguments, where `/proc/<pid>/cmdline` would show every value to the machine for as long as the command runs. It is the head of the launcher's stdin (a file made for the launch in a directory every sandboxed command sees as empty, and unlinked at once, then the command's own `input`, if any, behind it), and the shell that has dropped privileges reads and exports it, so a loader or shell-startup variable (`LD_PRELOAD`, `BASH_ENV`) is set only after the drop. A variable whose name is not a shell identifier (`INPUT_MAX-ITERATIONS`) cannot be exported by a shell and is left out, with a warning that names it.
- `refusedEgress()` and `shellNetworkUnavailable()` are what a host reports at the end of a run; the wording is the host's.

## Notes

- Both timeouts are opt-in. `timeout` bounds wall-clock time and `activityTimeout` bounds silence, meaning no output for that many milliseconds. Neither has a default, because a quiet child is not necessarily stuck. On timeout the child gets `SIGTERM`, then `SIGKILL`.
- `spawn` does not inherit your environment. When `env` is omitted, the child receives only `PATH` and `HOME`. Build the environment you want, for example with `resolveEnv` from `@arkwarden/core/secrets`.
- `spawn` resolves, rather than rejects, for a non-zero exit. A child ended by a signal resolves as exit code 1 with the signal named in `stderr`.
- Set `killGroup: true` to start the child in its own process group and kill the whole group. Without it, a grandchild can outlive its parent.
- Output retention is capped. Once a stream passes `maxRetainedBytes`, only the tail is kept, prefixed with a truncation note. Use `retain: "none"` if you only read the streaming callbacks.
- Tracked children are killed on `SIGINT`, `SIGTERM` and process exit. Sandboxed commands, background ones included, are tracked, so they are stopped with the host too (under `sudo unshare` through `sudo kill`, and only for process groups the sandbox itself started).
- The egress proxy tunnels by hostname and checks every address the name resolves to, but it cannot see inside the TLS session. A wildcard over a public suffix or a shared hosting domain (`*.co.uk`, `*.github.io`, `*.amazonaws.com`) is refused as an allow-list entry, by the parser and by `configureShellNetwork` and `startEgressProxy` (which throw), because anyone can register a name under it. A CDN host or a wildcard under a domain that is not on that curated list can still admit any bucket or service an attacker owns under it (and domain fronting through it): list the exact hosts a command needs.
- `$` removes secret-bearing variables from the child environment unless you pass `env: "inherit"`. What it echoes to the host log has secrets masked and a zero-width space put into any line that starts with `::` and into any `##[` or `##vso[`, so output from a checkout cannot act as a CI runner command. It blocks the event loop while it runs, so use `$async` for anything that can take long. On a timeout or an output overflow it throws instead of returning truncated output, and on POSIX it kills the command's whole process group first, as `$async` does (on Windows, only the direct child).
- `shell`'s `gitExec` ignores `~/.gitconfig` and system configuration, which can otherwise run programs or rewrite remotes. The repository's own `.git/config` is still read, but the keys that run a program (`core.fsmonitor`, `core.hooksPath`, `core.sshCommand`, `credential.helper`, `core.askPass`, `core.pager`) are pinned on the command line, and `core.gitProxy`, which git reads from the first place that sets it so a flag cannot override it, is switched off through an empty `GIT_PROXY_COMMAND` (which is in `GIT_CONFIG_ISOLATION_ENV`); the `git://` transport is refused. Hooks the repository or a checked-out submodule declares as `hook.<name>` (git 2.54 and later) are switched off by name. A config or hook an agent planted does not run in the host. Programs named by `filter.<name>`, `diff.<name>`, `merge.<name>` or `diff.external` are not neutralised there: deny agent writes to `.git/config` and `.gitattributes`, or use `createGitExec`, which reads the repository's drivers before each call and replaces them. That read and the call are two steps, so a configuration that changes between them is not covered, nor is an alias, which only runs when its name is the subcommand.
- `resolveWithinCwd` follows symlinks and refuses any path that leaves the workspace, including a symlink that points outside it. This fails closed on purpose. It returns the real path, not the lexical one: a lexical path is re-resolved at open time, so a concurrent writer could swap a directory for a link after the check. Use `openWithinCwd` to read, since even the real path can be raced if a real directory is replaced; it refuses a final-component symlink and re-checks the directory.
- `globToRegex` is deliberately a small subset (`**`, `*`, `?`) that avoids pathological backtracking, and the matching helpers in `pathMatch.ts` are written as self-contained functions so that `writeGateSource` can embed their source in scripts that run without module resolution.
- `publishWritePolicy` is best effort: a failure is logged as a warning and not thrown. Keep an independent check that fails closed.
- Logging goes through `@arkwarden/core/logger`. Call `setLogger` first if you want to see it.

## Versioning

This package follows semantic versioning. While the version is below 1.0.0, a minor release may contain breaking changes, so use a tilde range or an exact version if you need stability.

## Licence

AGPL-3.0-only. See [LICENSE](./LICENSE).
