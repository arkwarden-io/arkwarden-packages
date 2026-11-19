/**
 * The injectable logger seam.
 *
 * Every extracted module used to `import { log } from "#app/utils/cli"` and so
 * dragged in `@actions/core`, the GitHub Actions log sink, the `table` renderer
 * and the product's own usage-summary formatter. None of that belongs in a
 * shared package: a second consumer may not run in GitHub Actions at all.
 *
 * So the packages log through {@link log}, a thin façade that forwards to
 * whatever logger the host installed via {@link setLogger}. The host installs
 * its rich logger once at startup and every downstream package inherits it
 * without importing it. Nothing here formats, groups, boxes, or tabulates —
 * those are presentation concerns the host owns.
 *
 * The default is deliberately QUIET (stderr for warnings and errors only, and
 * only when a level is genuinely a problem). A library that has not been given
 * a logger must not decide on its own to write to a host's stdout — in a stdio
 * MCP server that stream is the JSON-RPC channel and one stray line corrupts
 * the framing. Warnings and errors go to stderr, which is always safe.
 */

interface Logger {
  info(...args: unknown[]): void;
  warning(...args: unknown[]): void;
  error(...args: unknown[]): void;
  success(...args: unknown[]): void;
  debug(...args: unknown[]): void;
}

function format(args: unknown[]): string {
  return args
    .map((arg) => {
      if (typeof arg === "string") return arg;
      if (arg instanceof Error) return `${arg.message}\n${arg.stack}`;
      try {
        // `JSON.stringify` returns undefined for a function or symbol, and throws on a
        // cycle or a BigInt; a log call must never be the thing that throws
        return JSON.stringify(arg) ?? String(arg);
      } catch {
        return String(arg);
      }
    })
    .join(" ");
}

/**
 * The fallback logger: stderr for `warning`/`error`, silence for everything
 * else. See the module note on why stdout is never touched by default.
 */
export const silentLogger: Logger = {
  info: () => {},
  success: () => {},
  debug: () => {},
  warning: (...args) => process.stderr.write(`warning: ${format(args)}\n`),
  error: (...args) => process.stderr.write(`error: ${format(args)}\n`),
};

let current: Logger = silentLogger;

/**
 * Install the host's logger. Call once, early — before anything that logs.
 * Passing `undefined` restores {@link silentLogger}, which is what tests want
 * between cases.
 */
export function setLogger(logger: Logger | undefined): void {
  current = logger ?? silentLogger;
}

/**
 * The façade every package logs through. Each call resolves the current logger
 * at call time, so a host that installs its logger after a module has already
 * been imported still captures that module's output.
 */
export const log: Logger = {
  info: (...args) => current.info(...args),
  warning: (...args) => current.warning(...args),
  error: (...args) => current.error(...args),
  success: (...args) => current.success(...args),
  debug: (...args) => current.debug(...args),
};
