<!-- markdownlint-disable MD013 MD060 -->

# `@infraweaver-io/sandbox`

Process supervision and — later — agent guardrails. This is step 3 of
PACKAGE-EXTRACTION-PLAN.md §5: the subprocess trio only.

## What's here now

| Module | Exports |
|---|---|
| `subprocess` | `spawn`, `SpawnOptions`, `SpawnResult`, `RetainMode`, `TailBuffer`, `SpawnTimeoutError`, `SPAWN_TIMEOUT_CODE`, `SPAWN_ACTIVITY_TIMEOUT_CODE`, `DEFAULT_MAX_RETAINED_BYTES`, `trackChild`, `untrackChild`, `killTrackedChildren`, `setSignalHandler` |
| `shell` | `$`, `DEFAULT_TIMEOUT_MS`, `DEFAULT_MAX_BUFFER` |
| `exitHandler` | `onExitSignal`, `exitWithSignal` |
| `activity` | `DEFAULT_ACTIVITY_TIMEOUT_MS`, `DEFAULT_ACTIVITY_CHECK_INTERVAL_MS` |

The load-bearing behaviours, all covered by tests that moved with the code:

- **Two independent timeouts.** `timeout` bounds wall clock; `activityTimeout` bounds IDLENESS —
  no stdout for N ms. Only stdout resets the idle timer, because stderr is where retry chatter
  lives and a provider retrying in a loop is not progress. This is the mechanism that detects a
  child which hangs rather than fails.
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

## Not yet extracted — the guardrails (step 6)

`writePolicy` · `gateServer` · `claudePretoolGate` · `nativeFsDenies` · `writeGateSource` ·
`pathSafety` still live in `infraweaver-action`.

**This is deliberate, and it is the one step in the plan that must not be compressed.** An LLM
writes and executes code inside that boundary, in customer CI. The plan schedules it as its own
step, behaviour-preserving, with its tests moving alongside the code and reviewed as if
hand-built — never bundled with scaffolding or feature work. Landing it here as a by-product of
setting up a monorepo is exactly the failure mode PACKAGE-EXTRACTION-PLAN.md §7 names.

When it lands, the cut line is already decided: the policy **mechanism** (allowed paths, refresh,
gate server, pre-tool interception, filesystem denies) moves; the policy **content** — which
paths a given product allows — is passed in, and `WRITE_POLICY_FILENAME` becomes a parameter.
