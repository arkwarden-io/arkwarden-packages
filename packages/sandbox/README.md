<!-- markdownlint-disable MD013 MD060 -->

# `@infraweaver-io/sandbox`

Process supervision (`spawn`, the `$` shell primitive) and the agent-guardrail primitives (path
confinement, the glob matcher, native-FS denies, the write gate).

## What's here now

| Module | Exports |
|---|---|
| `subprocess` | `spawn`, `SpawnOptions`, `TailBuffer`, `SpawnTimeoutError`, `SPAWN_TIMEOUT_CODE`, `SPAWN_ACTIVITY_TIMEOUT_CODE`, `DEFAULT_MAX_RETAINED_BYTES`, `trackChild`, `untrackChild`, `killTrackedChildren` |
| `shell` | `$` (synchronous, for short calls), `$async` (same contract without blocking the host: for anything that can run long), `gitExec`, `gitExecAsync`, `GIT_CONFIG_ISOLATION_ENV`, `DEFAULT_TIMEOUT_MS`, `DEFAULT_MAX_BUFFER` |
| `exitHandler` | `onExitSignal`, `exitWithSignal` |
| `activity` | `DEFAULT_ACTIVITY_TIMEOUT_MS`, `DEFAULT_ACTIVITY_CHECK_INTERVAL_MS` |
| `glob` | `globToRegex`, `isPathAllowed` |
| `pathMatch` | `normalizeRelativePath`, `matchesAnyGlob`, `denyMatchesGlob`, `realpathDeepest`, `RealpathOps`: the path handling around the glob compiler, with one definition, embedded in the write gate like `globToRegex` |
| `writePolicy` | `WritePolicy`, `writePolicyPath`, `publishWritePolicy` |
| `nativeFsDenies` | the per-agent native read/write deny tables + `harnessTmpdirWriteDenyClaude`, `runnerHomeWriteDenyClaude` |
| `pathSafety` | `resolveWithinCwd` |
| `writeGateSource` | `WRITE_GATE_HELPERS_SOURCE` |

The load-bearing behaviours, all covered by tests that moved with the code:

- **Two independent timeouts, both opt-in.** `timeout` bounds wall clock; `activityTimeout` bounds
  IDLENESS — no output for N ms. Neither has a default (`DEFAULT_ACTIVITY_TIMEOUT_MS` is 0): a quiet
  child is not a wedged one, so a caller that knows its child opts in. Stdout resets the idle timer,
  and so does stderr unless `stderrIsActivity: false` (for a harness whose stderr is retry chatter,
  where a provider retrying in a loop is not progress). The timer is not armed when no counted
  stream is a pipe, and it sends SIGTERM before SIGKILL. This is the mechanism that detects a child
  which hangs rather than fails.
- **`abortSignal` bounds everything the timers can't.** A runaway loop is never idle, so a caller
  that can see the problem from outside (a token quota, a budget) aborts with an `Error` reason,
  and that reason — not a derived "activity timeout" — is what the promise rejects with.
- **`killGroup` kills grandchildren.** A binary that forks through a shim survives a direct
  `child.kill()`, gets reparented to PID 1, holds the stdout pipe open, and `close` never fires.
  Detached spawn + negative-pid signal is what stops that becoming a zombie run.
- **Retention is capped.** `TailBuffer` keeps the tail and prefixes a truncation sentinel, so
  `+= chunk` can never breach V8's `kMaxLength`. `retain: "none"` skips buffering for callers
  that already drain via the streaming callbacks.
- **Signal-killed children are failures.** `(code=null, signal=SIGKILL)` resolves as exit 1 with
  the signal named in stderr, never as a silent success.
- **`$` filters the child env by default.** Secret-bearing names never reach a subprocess unless
  explicitly opted back in — see `resolveEnv` in `@infraweaver-io/core`.

Logging goes through `@infraweaver-io/core`'s injectable `log`. Install your logger with
`setLogger` before spawning anything, or this package stays quiet.

## Step 6 status — the guardrails EXTRACTED, except the harness-bound pair

`writePolicy` · `nativeFsDenies` · `writeGateSource` · `pathSafety` · `glob` landed here (the
table above), each behaviour-preserving with its tests moved alongside. `gateServer` and
`claudePretoolGate` stay in `infraweaver-action` **deliberately** — they are harness-bound
(they speak the agent CLIs' own hook protocols), which is the per-product half of the cut.

The security posture that governed the move still governs changes: an LLM writes and executes
code inside this boundary, in customer CI. Review edits here as if hand-built — never bundle
them into scaffolding or feature work.

When it lands, the cut line is already decided: the policy **mechanism** (allowed paths, refresh,
gate server, pre-tool interception, filesystem denies) moves; the policy **content** — which
paths a given product allows — is passed in, and `WRITE_POLICY_FILENAME` becomes a parameter.

## Breaking changes in the next release

These changes were committed as `fix` or `feat` and break callers; they ship together in the next release of `@infraweaver-io/sandbox`.

- `DEFAULT_ACTIVITY_TIMEOUT_MS` is `0` (it was `300000`). A `spawn()` call that passes no `activityTimeout` no longer has an idle bound, so give it `activityTimeout` or a wall-clock `timeout`; code that imports the constant as a number to compute a budget now gets `0`.
- `$` throws on `ETIMEDOUT` and `ENOBUFS` even when `onError` is given (`onError` runs first, then the call throws). It used to return the empty or truncated output, which callers could mistake for a result.
- `harnessTmpdirWriteDenyClaude(tmpdir, filePrefix)` throws on a prefix that is not a plain file-name prefix, and the `.git` read and write deny sets are longer, so a command the previous lists allowed may now be refused.
- `RUNNER_COMMAND_FILES` (`GITHUB_ENV`, `GITHUB_OUTPUT`, `GITHUB_PATH`, `GITHUB_STEP_SUMMARY` and the like) are withheld from a child's environment in both modes; a child that appends to one needs it on the user allow-list.
- `$` redacts the command echo and the output it logs, and Corepack output goes to `log.debug`; output that used to appear on stdout or stderr is gone unless the host's logger shows debug.
