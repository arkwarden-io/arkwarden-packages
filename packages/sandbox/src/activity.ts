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
 * Generic `spawn()` idle default for ordinary short-lived subprocesses (probes,
 * package-manager invocations, dependency installs). These should be producing
 * output steadily, so a comparatively tight budget catches a wedged command
 * promptly.
 *
 * A long-silent-tool tolerance (an agent harness waiting on a multi-minute git
 * fetch) is NOT the default — pass an explicit, larger `activityTimeout` at those
 * call sites, so the generous budget is visible where it is taken rather than
 * applied to every subprocess in the process.
 */
export const DEFAULT_ACTIVITY_TIMEOUT_MS = 300_000;

/** How often the activity timer compares idle time against its budget. */
export const DEFAULT_ACTIVITY_CHECK_INTERVAL_MS = 5_000;
