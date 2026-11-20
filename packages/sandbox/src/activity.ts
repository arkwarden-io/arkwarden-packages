/**
 * Idle budgets for supervised subprocesses.
 *
 * Only the two constants `spawn()` reads moved here. The action's `utils/activity.ts`
 * also owns the PROCESS-WIDE output monitor (it wraps `process.stdout.write` and
 * carries a noise-pattern list naming `[mcp-proxy]` and agent-harness diagnostics).
 * That monitor is not extracted: it patches global streams and its noise patterns
 * describe one product's log lines, so it stays with the product until a second
 * consumer needs it.
 */

/**
 * Generic `spawn()` idle default: none (0 disables the idle timer).
 *
 * A quiet child is not a wedged one: a dependency install that reports little, a
 * scanner that prints nothing until it finishes, a build step behind a pipe. A
 * default of 300 s killed those, with SIGTERM and then SIGKILL, in every consumer
 * that did not pass its own value. The idle timer is for a caller that knows how
 * its child behaves: pass an explicit `activityTimeout` (and `timeout`, the wall
 * clock) where a hang rather than a failure is the risk, so the budget is visible
 * where it is taken rather than applied to every subprocess in the process.
 */
export const DEFAULT_ACTIVITY_TIMEOUT_MS = 0;

/** How often the activity timer compares idle time against its budget. */
export const DEFAULT_ACTIVITY_CHECK_INTERVAL_MS = 5_000;
