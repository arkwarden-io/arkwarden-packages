import { type ChildProcess, spawn as nodeSpawn } from "node:child_process";
import { performance } from "node:perf_hooks";
import { StringDecoder } from "node:string_decoder";
import { errorMessage } from "@arkwarden/core/errors";
import { log } from "@arkwarden/core/logger";
import { DEFAULT_ACTIVITY_CHECK_INTERVAL_MS, DEFAULT_ACTIVITY_TIMEOUT_MS } from "./activity.ts";
import { onExitSignal } from "./exitHandler.ts";

type TrackChildOptions = {
  child: ChildProcess;
  // if true, kill the entire process group (requires detached spawn)
  killGroup?: boolean;
  // delivers a signal to the child's group when the host cannot (a group owned by root, which
  // `process.kill(-pid)` is refused with EPERM). Used in place of the group kill; the child is
  // then done when it has exited, as the group probe cannot see into the group either.
  signalGroup?: (signal: "SIGTERM" | "SIGKILL") => void;
};

type Tracked = Pick<TrackChildOptions, "killGroup" | "signalGroup">;

// sentinel codes for timeout rejections — callers use these to distinguish
// timeouts from other errors without string-matching on the error message,
// which is fragile to rewording.
export const SPAWN_TIMEOUT_CODE = "E_SPAWN_TIMEOUT";
export const SPAWN_ACTIVITY_TIMEOUT_CODE = "E_SPAWN_ACTIVITY_TIMEOUT";

export class SpawnTimeoutError extends Error {
  readonly code: typeof SPAWN_TIMEOUT_CODE | typeof SPAWN_ACTIVITY_TIMEOUT_CODE;
  /** What the child had written to stdout before it was killed (the retained tail). */
  readonly stdout: string;
  /** What the child had written to stderr before it was killed (the retained tail). */
  readonly stderr: string;
  constructor(
    message: string,
    code: typeof SPAWN_TIMEOUT_CODE | typeof SPAWN_ACTIVITY_TIMEOUT_CODE,
    output: { stdout?: string; stderr?: string } = {},
  ) {
    super(message);
    this.name = "SpawnTimeoutError";
    this.code = code;
    this.stdout = output.stdout ?? "";
    this.stderr = output.stderr ?? "";
  }
}

// track all spawned child processes for cleanup on Ctrl+C
const activeChildren = new Map<ChildProcess, Tracked>();

// track a child process for cleanup on Ctrl+C
export function trackChild(options: TrackChildOptions): void {
  // the signal handler cleans up all tracked children
  // so we only have to install it once some child gets tracked
  installSignalHandler();
  activeChildren.set(options.child, {
    killGroup: options.killGroup ?? false,
    ...(options.signalGroup ? { signalGroup: options.signalGroup } : {}),
  });
}

// untrack a child process
export function untrackChild(child: ChildProcess): void {
  activeChildren.delete(child);
}

/** How often a killed process group is checked for survivors. Bounds the pid-reuse window. */
const GROUP_POLL_MS = 50;

/** Whether anything is still running in the process group led by `pid`. */
function groupIsAlive(pid: number): boolean {
  try {
    process.kill(-pid, 0);
    return true;
  } catch {
    // ESRCH: the group is gone. EPERM: it is not ours to signal
    return false;
  }
}

// kill all tracked children without exiting
export function killTrackedChildren() {
  for (const [child, { killGroup, signalGroup }] of activeChildren) {
    if (signalGroup) {
      try {
        signalGroup("SIGKILL");
        continue;
      } catch {
        // fall through to direct kill
      }
    }
    if (killGroup && child.pid) {
      try {
        process.kill(-child.pid, "SIGKILL");
        continue;
      } catch {
        // fall through to direct kill
      }
    }
    child.kill("SIGKILL");
  }
}

// install signal handlers once (call early in process lifecycle)
let handlersInstalled = false;
function installSignalHandler(): void {
  if (handlersInstalled) return;
  handlersInstalled = true;
  // a plain exit or an uncaught exception ends the process without a signal, and
  // would otherwise leave detached process groups running with nobody to wait for
  // them. Only synchronous work is allowed here, which a SIGKILL is.
  process.once("exit", killTrackedChildren);
  onExitSignal(async (signal) => {
    const count = activeChildren.size;
    if (count > 0) {
      log.info(`» received ${signal}, stopping ${count} subprocess(es)...`);
    }
    await terminateTrackedChildren(SIGNAL_GRACE_MS);
  });
}

/**
 * How long tracked children get to act on SIGTERM when the host itself is signalled, before
 * the SIGKILL. Inside the exit handler's own 10 s deadline, so a child that ignores it still
 * costs the caller no more than this.
 */
const SIGNAL_GRACE_MS = 3000;
const SIGNAL_POLL_MS = 50;

/**
 * Stop every tracked child the way a CI runner cancelling a job expects: SIGTERM first, so a
 * terraform holding a state lock can release it, then SIGKILL for whatever is still there after
 * `graceMs`. A group is only done when every member has gone, not when its leader has.
 */
export async function terminateTrackedChildren(graceMs: number): Promise<void> {
  const pending = [...activeChildren].map(([child, { killGroup, signalGroup }]) => ({
    child,
    killGroup,
    signalGroup,
  }));
  const signalAll = (signal: "SIGTERM" | "SIGKILL"): void => {
    for (const { child, killGroup, signalGroup } of pending) {
      if (signalGroup) {
        try {
          signalGroup(signal);
          continue;
        } catch {
          // fall through to direct signal
        }
      }
      if (killGroup && child.pid) {
        try {
          process.kill(-child.pid, signal);
          continue;
        } catch {
          // fall through to direct signal
        }
      }
      try {
        child.kill(signal);
      } catch {
        // already gone
      }
    }
  };
  // A child seen gone is dropped for good: its group id is free for the kernel to reuse, so it
  // is never probed or signalled again.
  const sweep = (): boolean => {
    for (let i = pending.length - 1; i >= 0; i--) {
      const { child, killGroup, signalGroup } = pending[i]!;
      const running =
        killGroup && child.pid && !signalGroup
          ? groupIsAlive(child.pid)
          : child.exitCode === null && child.signalCode === null;
      if (!running) pending.splice(i, 1);
    }
    return pending.length > 0;
  };

  signalAll("SIGTERM");
  const deadline = Date.now() + graceMs;
  while (sweep() && Date.now() < deadline) {
    await new Promise<void>((done) => setTimeout(done, SIGNAL_POLL_MS));
  }
  if (sweep()) signalAll("SIGKILL");
}

/**
 * Controls what the wrapper retains in memory across the child's lifetime
 * for the post-hoc `SpawnResult.stdout` / `SpawnResult.stderr` snapshots.
 *
 * Streaming callbacks (`onStdout` / `onStderr`) fire regardless — `retain`
 * only governs the buffered snapshot returned in `SpawnResult`.
 *
 * - `"tail"` (default): keep the last `maxRetainedBytes` UTF-16 code units
 *   of each stream. Once the cap is exceeded, oldest bytes are sliced off
 *   and the result is prefixed with a `... [N MiB truncated] ...` sentinel.
 *   Right default for short-lived commands whose failure mode is in their
 *   final output (git errors, install failures, hook scripts).
 * - `"none"`: skip the buffer entirely. `SpawnResult.stdout` / `.stderr`
 *   are empty strings. Use this for long-lived streaming agents that already
 *   drain via `onStdout` / `onStderr` and never read the buffered snapshot.
 *
 * Default cap is 8 MiB — well below V8's ~1 GiB `kMaxLength` so `+= chunk`
 * can never throw `RangeError: Invalid string length`.
 */
type RetainMode = "tail" | "none";

export const DEFAULT_MAX_RETAINED_BYTES = 8 * 1024 * 1024;

/** How long a child gets to act on SIGTERM before it is sent SIGKILL. */
const SIGKILL_GRACE_MS = 5000;
/**
 * How long the output streams get to drain after a child that was killed (timeout, idle, abort)
 * has exited. `close` waits for every holder of the pipe, and a grandchild that outlives the
 * child (a background `sleep`, a daemon the child started) keeps it open for as long as it
 * likes — so the promise would stay pending long after the kill. Past this window the streams
 * are destroyed and the call settles on the exit.
 */
const KILLED_DRAIN_MS = 250;

export interface SpawnOptions {
  cmd: string;
  args: string[];
  env?: NodeJS.ProcessEnv;
  input?: string;
  timeout?: number;
  // activity timeout: kill process if no output for this many ms (default:
  // DEFAULT_ACTIVITY_TIMEOUT_MS, which is 0: off. Opt in per call). stdout resets the timer, and so
  // does stderr unless `stderrIsActivity` is false. A stream that is not a pipe
  // cannot reset it, so the timer is not armed at all when no counted stream is one.
  // The child is sent SIGTERM first and SIGKILL if it is still there 5 s later.
  activityTimeout?: number;
  // whether stderr output counts as activity (default true). Set false for an agent
  // harness whose stderr is retry noise and only stdout is real progress.
  stderrIsActivity?: boolean;
  // fired synchronously when the activity timeout kills the process. used by
  // callers to tear down shared resources like an MCP HTTP server so that
  // lingering SSE reconnects don't keep an outer activity timer alive after
  // the subprocess is already dead.
  onActivityTimeout?: (() => void) | undefined;
  // kill the process (group) when this signal aborts. the activity timer bounds
  // IDLENESS; this is the seam for bounding anything else the caller can only
  // observe from outside — e.g. a per-run token quota, whose whole point is that
  // a runaway loop is never idle. `reason` (an Error) becomes the spawn failure
  // message, so the caller's diagnosis reaches the operator instead of a bare
  // "killed by signal".
  abortSignal?: AbortSignal | undefined;
  cwd?: string;
  stdio?: ("pipe" | "ignore" | "inherit")[];
  onStdout?: (chunk: string) => void;
  onStderr?: (chunk: string) => void;
  // when true, spawn the child detached (its own process group) and route all
  // kill paths (timeout, activity timeout, ctrl-c) through `process.kill(-pid, ...)`
  // so signals reach grandchildren too. critical for binaries that fork through
  // a shim: without killGroup, SIGKILL only hits the shim and the native binary
  // is reparented to PID 1, holds our stdout pipe open, keeps emitting output,
  // and `child.on("close")` never fires — producing zombie runs that hang until
  // the CI job timeout.
  killGroup?: boolean;
  // how long a child gets to act on SIGTERM before SIGKILL (default SIGKILL_GRACE_MS, 5 s).
  // a seam for tests, so a child that ignores SIGTERM does not cost five real seconds.
  killGraceMs?: number;
  retain?: RetainMode;
  maxRetainedBytes?: number;
}

/**
 * Bounded string accumulator that keeps the tail of appended chunks.
 * Once the cap is exceeded, oldest bytes are sliced off and `toString()`
 * prefixes the survivors with a sentinel describing the elided byte count.
 *
 * Exported because long-lived agent runtimes also accumulate per-run narration
 * strings independently of the spawn wrapper and need the same protection
 * against V8's `kMaxLength`.
 */
export class TailBuffer {
  // explicit field declarations rather than constructor parameter properties:
  // node's strip-only TS loader rejects `constructor(private readonly cap: number)`
  // with ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX.
  private readonly cap: number;
  private buffer = "";
  private truncatedBytes = 0;

  constructor(cap: number) {
    this.cap = cap;
  }

  append(chunk: string): void {
    if (this.cap <= 0) return;
    this.buffer += chunk;
    // Trim lazily, only once the buffer has grown to twice the cap. Slicing on every
    // append copied the whole tail for each 64 KiB chunk (about 4 ms apiece at the
    // default cap); `toString` cuts the survivors to the cap, so what a caller reads
    // is the same last `cap` code units either way.
    if (this.buffer.length > this.cap * 2) {
      const drop = this.buffer.length - this.cap;
      this.truncatedBytes += drop;
      this.buffer = this.buffer.slice(drop);
    }
  }

  toString(): string {
    const excess = Math.max(0, this.buffer.length - this.cap);
    const truncated = this.truncatedBytes + excess;
    if (truncated === 0) return this.buffer;
    const mib = (truncated / 1024 / 1024).toFixed(1);
    return `... [${mib} MiB truncated by retain:tail cap] ...\n${excess > 0 ? this.buffer.slice(excess) : this.buffer}`;
  }
}

interface SpawnResult {
  stdout: string;
  stderr: string;
  exitCode: number;
  durationMs: number;
}

/**
 * Spawn a subprocess with streaming callbacks and buffered results
 */
export async function spawn(options: SpawnOptions): Promise<SpawnResult> {
  const activityTimeoutMs = options.activityTimeout ?? DEFAULT_ACTIVITY_TIMEOUT_MS;

  installSignalHandler();

  const startTime = performance.now();
  // capped accumulators — unbounded `+= chunk` previously crashed the wrapper
  // with `RangeError: Invalid string length` once V8's ~1 GiB kMaxLength was
  // breached on long-lived agent subprocesses. retain:"none" skips the buffer
  // entirely for callers that already drain via onStdout/onStderr.
  const retain: RetainMode = options.retain ?? "tail";
  const cap = options.maxRetainedBytes ?? DEFAULT_MAX_RETAINED_BYTES;
  const stdoutBuffer = retain === "none" ? null : new TailBuffer(cap);
  const stderrBuffer = retain === "none" ? null : new TailBuffer(cap);

  // Decode each stream through a StringDecoder so a multi-byte UTF-8 character
  // split across a pipe-chunk boundary (64 KiB) is reassembled instead of
  // decoding to U+FFFD on both sides. `data.toString()` per chunk corrupted
  // non-ASCII agent output that the NDJSON parsers downstream then carried
  // into PR bodies.
  const stdoutDecoder = new StringDecoder("utf8");
  const stderrDecoder = new StringDecoder("utf8");

  const killGroup = options.killGroup ?? false;

  return new Promise((resolve, reject) => {
    // security: caller must provide complete env object, not merged with process.env
    const child = nodeSpawn(options.cmd, options.args, {
      env: options.env || {
        PATH: process.env.PATH || "",
        HOME: process.env.HOME || "",
      },
      stdio: options.stdio || ["pipe", "pipe", "pipe"],
      cwd: options.cwd || process.cwd(),
      detached: killGroup,
      // On Windows `detached` gives a console application its own console window
      // — one per spawned terraform/tflint/trivy child, on the operator's desktop
      // — while the group kill it exists for is POSIX-only there. Hide the
      // window; nothing observes it.
      windowsHide: true,
    });

    // sends `signal` to the entire process group when killGroup is set, so
    // grandchildren (e.g. a native binary spawned by a Node shim) die with the
    // parent. falls back to a direct child kill if the process-group send fails
    // (common when the child already exited or was never made a group leader).
    const killSelf = (signal: NodeJS.Signals): void => {
      if (killGroup && child.pid) {
        try {
          process.kill(-child.pid, signal);
          return;
        } catch {
          // fall through to direct kill
        }
      }
      child.kill(signal);
    };

    // track child for cleanup on Ctrl+C
    trackChild({ child, killGroup });

    let timeoutId: NodeJS.Timeout | undefined;
    let sigkillEscalatorId: NodeJS.Timeout | undefined;
    // `child.killed` is true as soon as ANY signal was delivered, so after the
    // SIGTERM it can never say whether the child is still running. This flag is
    // set only when the process has really gone.
    let hasExited = false;
    // how the child ended, once it has: the drain after a kill settles with it
    let exitStatus: { code: number | null; signal: NodeJS.Signals | null } | undefined;
    let settled = false;
    let drainTimerId: NodeJS.Timeout | undefined;
    // set when a timeout, idle kill or abort has decided the child is finished
    let isKilled = false;

    // `close` needs the pipes closed as well as the process gone. After a kill we have decided the
    // child is finished, so do not let a grandchild that kept a pipe open hold the promise: give
    // the buffered output a moment to arrive, then destroy the streams and settle. The kill and
    // the exit can come in either order (a child that has exited while a grandchild holds the
    // pipe is killed later by the timers), so this runs from both and acts once both have happened.
    const armDrain = (): void => {
      if (settled || drainTimerId || !isKilled || !exitStatus) return;
      const { code, signal } = exitStatus;
      drainTimerId = setTimeout(() => {
        child.stdout?.destroy();
        child.stderr?.destroy();
        settleFromExit(code, signal);
      }, KILLED_DRAIN_MS);
    };

    // SIGTERM now, SIGKILL after a grace period if the child ignores it. Tracked so
    // a prompt exit clears it instead of keeping node alive for the grace period.
    const terminate = (): void => {
      isKilled = true;
      killSelf("SIGTERM");
      armDrain();
      if (sigkillEscalatorId) return;
      const graceMs = options.killGraceMs ?? SIGKILL_GRACE_MS;
      if (!killGroup) {
        sigkillEscalatorId = setTimeout(() => {
          if (!hasExited) killSelf("SIGKILL");
        }, graceMs);
        return;
      }
      // The leader exiting says nothing about the rest of its group: a grandchild that traps
      // SIGTERM outlives it, and the call has usually settled by now. So the group is watched,
      // not the leader, and the watch outlives the settle (see clearEscalator).
      //
      // The group id is the leader's pid, and once every member is gone the kernel may hand that
      // number to an unrelated process that then leads a group of its own. A single timer that
      // probed and killed at the end of the grace would leave that whole period open to it, so the
      // group is polled instead: the first probe that finds it empty ends the watch for good, and
      // the SIGKILL goes out only when the group was seen alive one poll ago. What is left is the
      // poll interval, not the grace.
      const deadline = performance.now() + graceMs;
      // The watch is unref'd and the child is no longer tracked, so a host that exits right after
      // the call settles would never reach the SIGKILL: its own exit sends it instead, to a group
      // seen alive a moment ago.
      const killOnExit = (): void => {
        if (child.pid && groupIsAlive(child.pid)) killSelf("SIGKILL");
      };
      process.once("exit", killOnExit);
      const stop = (): void => {
        process.removeListener("exit", killOnExit);
        if (sigkillEscalatorId) clearInterval(sigkillEscalatorId);
      };
      sigkillEscalatorId = setInterval(
        () => {
          if (!child.pid || !groupIsAlive(child.pid)) return stop();
          if (performance.now() < deadline) return;
          stop();
          killSelf("SIGKILL");
        },
        Math.min(GROUP_POLL_MS, graceMs),
      );
      // the watch can outlast the promise; it must not keep node alive
      sigkillEscalatorId.unref();
    };
    // a prompt exit has no use for the escalator, except for a group: its grandchildren may
    // still be running and the SIGKILL is the only thing that bounds them.
    const clearEscalator = (): void => {
      if (sigkillEscalatorId && !killGroup) clearTimeout(sigkillEscalatorId);
    };
    let activityCheckIntervalId: NodeJS.Timeout | undefined;
    let isTimedOut = false;
    let isActivityTimedOut = false;
    let lastActivityTime = performance.now();
    // idle-ms snapshot taken at the moment the activity timer decides to kill.
    // we reuse it when composing the SpawnTimeoutError so a final stdout chunk
    // that races with `close` (and resets lastActivityTime via updateActivity)
    // can't make the error message contradict the "no output for Ns" log line.
    let killedAtIdleMs: number | undefined;

    // overall timeout
    if (options.timeout) {
      timeoutId = setTimeout(() => {
        isTimedOut = true;
        terminate();
      }, options.timeout);
    }

    // activity timeout: kill if no output for too long. Armed only when a stream
    // that counts as activity is actually piped; otherwise nothing could ever
    // reset it and a healthy child would be killed at the budget.
    const stderrIsActivity = options.stderrIsActivity ?? true;
    const activityObservable = Boolean(child.stdout) || (stderrIsActivity && Boolean(child.stderr));
    if (activityTimeoutMs > 0 && activityObservable) {
      log.debug(
        `spawn activity timer: pid=${child.pid} cmd=${options.cmd} timeout=${activityTimeoutMs}ms`,
      );
      // a budget shorter than the check interval could not be honoured, so check
      // at a quarter of the budget when that is sooner.
      const checkIntervalMs = Math.min(
        DEFAULT_ACTIVITY_CHECK_INTERVAL_MS,
        Math.max(50, Math.floor(activityTimeoutMs / 4)),
      );
      activityCheckIntervalId = setInterval(() => {
        const idleMs = performance.now() - lastActivityTime;
        log.debug(
          `spawn activity check: pid=${child.pid} idle=${Math.round(idleMs)}ms / ${activityTimeoutMs}ms`,
        );
        if (idleMs > activityTimeoutMs) {
          isActivityTimedOut = true;
          killedAtIdleMs = idleMs;
          const idleSec = Math.round(idleMs / 1000);
          log.info(
            `no output for ${idleSec}s from pid=${child.pid} (${options.cmd}), stopping process${killGroup ? " group" : ""}`,
          );
          terminate();
          clearInterval(activityCheckIntervalId);
          try {
            options.onActivityTimeout?.();
          } catch (err) {
            log.debug(`spawn onActivityTimeout handler threw: ${errorMessage(err)}`);
          }
        }
      }, checkIntervalMs);
    }

    // caller-driven abort. SIGKILL rather than SIGTERM because the reasons for
    // aborting here are ones where letting the child keep working is the
    // failure — a graceful window would be more of exactly what we are stopping.
    let abortReason: Error | undefined;
    const onAbort = () => {
      if (abortReason) return;
      const reason = options.abortSignal?.reason;
      abortReason = reason instanceof Error ? reason : new Error(String(reason ?? "aborted"));
      log.info(
        `aborting pid=${child.pid} (${options.cmd})${killGroup ? " group" : ""}: ${abortReason.message}`,
      );
      isKilled = true;
      killSelf("SIGKILL");
      armDrain();
    };
    if (options.abortSignal) {
      if (options.abortSignal.aborted) onAbort();
      else options.abortSignal.addEventListener("abort", onAbort, { once: true });
    }

    function updateActivity(): void {
      lastActivityTime = performance.now();
    }

    // wrap handlers in try/catch as defense in depth for synchronous throws
    // inside the listener body. the historical `+= chunk` RangeError was such
    // a throw — synchronous and fatal under node's default uncaught-exception
    // policy. with the TailBuffer cap in place the wrapper-side `append` can
    // no longer throw, but the catch keeps protecting against any future
    // synchronous regression in this path.
    //
    // note: this does NOT catch rejections from async user callbacks —
    // `options.onStdout?.(chunk)` returns a Promise in the agent callers and a
    // throw inside an async callback surfaces as an unhandled Promise rejection,
    // not a synchronous exception. agent callers handle their own NDJSON-parse
    // failures internally; the synchronous protection here is what matters for
    // the RangeError class of bugs.
    if (child.stdout) {
      child.stdout.on("data", (data: Buffer) => {
        try {
          updateActivity();
          const chunk = stdoutDecoder.write(data);
          if (!chunk) return; // whole buffer was a partial multi-byte char
          stdoutBuffer?.append(chunk);
          options.onStdout?.(chunk);
        } catch (err) {
          log.debug(`spawn stdout handler threw: ${errorMessage(err)}`);
        }
      });
    }

    if (child.stderr) {
      child.stderr.on("data", (data: Buffer) => {
        try {
          if (stderrIsActivity) updateActivity();
          const chunk = stderrDecoder.write(data);
          if (!chunk) return; // whole buffer was a partial multi-byte char
          stderrBuffer?.append(chunk);
          options.onStderr?.(chunk);
        } catch (err) {
          log.debug(`spawn stderr handler threw: ${errorMessage(err)}`);
        }
      });
    }

    // Flush any bytes still held by the decoders (a trailing incomplete
    // multi-byte sequence at stream end) into the buffers and the callbacks,
    // so the final line reaching an NDJSON parser is complete. Called at the
    // top of both the close and error handlers, before stdout/stderr are read.
    function flushDecoders(): void {
      const tailOut = stdoutDecoder.end();
      if (tailOut) {
        stdoutBuffer?.append(tailOut);
        try {
          options.onStdout?.(tailOut);
        } catch {
          /* mirror the per-chunk handler's swallow of sync callback throws */
        }
      }
      const tailErr = stderrDecoder.end();
      if (tailErr) {
        stderrBuffer?.append(tailErr);
        try {
          options.onStderr?.(tailErr);
        } catch {
          /* mirror the per-chunk handler's swallow of sync callback throws */
        }
      }
    }

    // the settle path shared by `close` (every stream ended) and, for a child that was killed, a
    // short drain after `exit`. Runs once.
    const settleFromExit = (exitCode: number | null, signal: NodeJS.Signals | null): void => {
      if (settled) return;
      settled = true;
      if (drainTimerId) clearTimeout(drainTimerId);
      const durationMs = performance.now() - startTime;

      hasExited = true;
      flushDecoders();
      untrackChild(child);
      if (timeoutId) clearTimeout(timeoutId);
      clearEscalator();
      if (activityCheckIntervalId) clearInterval(activityCheckIntervalId);
      options.abortSignal?.removeEventListener("abort", onAbort);

      // checked before the timeout branches: an abort kills the child, which
      // then stops producing output, so a slow close would otherwise be
      // reported as an activity timeout and bury the real reason.
      if (abortReason) {
        reject(abortReason);
        return;
      }

      if (isTimedOut) {
        reject(
          new SpawnTimeoutError(
            `process timed out after ${options.timeout}ms`,
            SPAWN_TIMEOUT_CODE,
            { stdout: stdoutBuffer?.toString() ?? "", stderr: stderrBuffer?.toString() ?? "" },
          ),
        );
        return;
      }

      if (isActivityTimedOut) {
        // prefer the idle-ms captured when the kill fired (killedAtIdleMs).
        // recomputing from lastActivityTime here would be wrong if the child
        // emitted one final stdout chunk between SIGKILL and close — the
        // chunk's updateActivity() would reset lastActivityTime and the error
        // would report near-zero idle, contradicting the kill-site log line.
        const idleMs = killedAtIdleMs ?? performance.now() - lastActivityTime;
        const idleSec = Math.round(idleMs / 1000);
        reject(
          new SpawnTimeoutError(
            `activity timeout: no output for ${idleSec}s`,
            SPAWN_ACTIVITY_TIMEOUT_CODE,
            { stdout: stdoutBuffer?.toString() ?? "", stderr: stderrBuffer?.toString() ?? "" },
          ),
        );
        return;
      }

      // when a child is killed by signal (OOM, segfault, external SIGTERM),
      // node delivers (code=null, signal=<name>). without this branch,
      // `exitCode || 0` coerced null to 0 and lifecycle hooks silently
      // appeared to succeed when they'd actually been killed — caller
      // checked `result.exitCode !== 0` and moved on.
      let resolvedExitCode = exitCode ?? 0;
      let resolvedStderr = stderrBuffer?.toString() ?? "";
      if (exitCode === null && signal) {
        const killMsg = `[spawn] ${options.cmd}: killed by signal ${signal}`;
        resolvedStderr = resolvedStderr ? `${resolvedStderr}\n${killMsg}` : killMsg;
        resolvedExitCode = 1;
      }

      resolve({
        stdout: stdoutBuffer?.toString() ?? "",
        stderr: resolvedStderr,
        exitCode: resolvedExitCode,
        durationMs,
      });
    };

    child.on("close", settleFromExit);

    child.on("exit", (exitCode, signal) => {
      hasExited = true;
      exitStatus = { code: exitCode, signal };
      armDrain();
    });

    child.on("error", (error) => {
      if (settled) return;
      settled = true;
      if (drainTimerId) clearTimeout(drainTimerId);
      const durationMs = performance.now() - startTime;

      hasExited = true;
      flushDecoders();
      untrackChild(child);
      if (timeoutId) clearTimeout(timeoutId);
      clearEscalator();
      if (activityCheckIntervalId) clearInterval(activityCheckIntervalId);
      options.abortSignal?.removeEventListener("abort", onAbort);

      // surface the spawn error in stderr so callers (e.g. lifecycle hook
      // warnings) don't just see "exit code 1, output: (empty)" when the
      // command was misspelled, missing, or unexecutable. without this a
      // user with a bad postCheckout script got an opaque failure, retried
      // per the guidance, and hit the same wall every run.
      const errMsg = `[spawn] ${options.cmd}: ${error.message}`;
      log.error(errMsg);
      const existingStderr = stderrBuffer?.toString() ?? "";
      const finalStderr = existingStderr ? `${existingStderr}\n${errMsg}` : errMsg;

      resolve({
        stdout: stdoutBuffer?.toString() ?? "",
        stderr: finalStderr,
        exitCode: 1,
        durationMs,
      });
    });

    if (child.stdin && options.stdio?.[0] !== "ignore") {
      // The write end is ended whether or not there is anything to write. Left
      // open, any child that reads stdin to end of file (cat, a tool that switches
      // to "read from stdin" when it is not a terminal) waits for ever.
      // A child that exits before draining stdin (crash on startup, an
      // immediately-exiting hook) makes this write emit EPIPE on the stream.
      // An unhandled stream 'error' throws and kills the whole process,
      // bypassing the caller's error rendering — child.on("error") does not
      // cover stdin stream errors. Swallow it: the exit is surfaced via
      // close/error.
      child.stdin.on("error", (e: Error) => {
        log.debug(`spawn stdin write failed: ${e.message}`);
      });
      if (options.input) child.stdin.write(options.input);
      child.stdin.end();
    }
  });
}
