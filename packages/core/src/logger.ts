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
 * A value from outside the host (a checked-out manifest, a subprocess's stderr) made safe to
 * put inside one log line. It is returned as a quoted JSON string, so CR, LF and every other
 * control character become escapes: a value cannot start a new line, and a line that begins
 * `::` is how GitHub Actions reads a workflow command (`::add-mask::`, `::set-output`,
 * `::stop-commands::`). Unicode line separators are escaped too, and the result is cut at
 * `maxLength` characters so one value cannot flood the log.
 */
export function quoteForLog(value: unknown, maxLength = 200): string {
  const text = String(value);
  const clipped = text.length > maxLength ? `${text.slice(0, maxLength)}…` : text;
  return JSON.stringify(clipped).replace(
    /[\u007f-\u009f\u2028\u2029]/g,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
}

/** U+001C to U+001F, built from code points so the source holds no raw control characters. */
const SEPARATORS = String.fromCharCode(0x1c, 0x1d, 0x1e, 0x1f);

/**
 * What a CI runner would run as a command. GitHub Actions' `::name::`
 * counts at the start of a line, after any leading whitespace: the runner trims with
 * .NET's `Char.IsWhiteSpace`, which is wider than JS `\s` in one way that matters here, the
 * next-line character U+0085 and the separators U+001C to U+001F (JS adds U+FEFF, which the
 * runner keeps, so it is harmless to include). Azure's `##vso[`, and the `##[` form that Azure and
 * the Actions runner's older parser read, count anywhere in a line.
 * The runner reads the step's output streams for them, so text from a checkout that reaches
 * the log could forge an annotation, add a mask, stop command processing or set an output.
 * `\r`, `\u2028` and `\u2029` end a line for the runner as `\n` does, and `^` with `m`
 * knows them all. The leading run is therefore horizontal whitespace only: `\s` also matches
 * those line breaks, so a run of blank lines was rescanned from every line start (quadratic
 * on text a checkout controls). Each line is now scanned once.
 */
const HORIZONTAL_SPACE =
  "\\t\\v\\f \\u00a0\\u1680\\u2000-\\u200a\\u202f\\u205f\\u3000\\ufeff\\u0085";
const RUNNER_COMMAND_AT_LINE_START = new RegExp(
  `^([${HORIZONTAL_SPACE}${SEPARATORS}]*)(?=::)`,
  "gmu",
);
const RUNNER_COMMAND_ANYWHERE = /(##)(?=(?:vso)?\[)/giu;

/**
 * `text` with a zero-width space inside anything a runner would read as a command, so it
 * stays readable but is no longer one. Applying it twice changes nothing more.
 */
export function neutraliseRunnerCommands(text: string): string {
  return text
    .replace(RUNNER_COMMAND_AT_LINE_START, "$1\u200b")
    .replace(RUNNER_COMMAND_ANYWHERE, "$1\u200b");
}

/**
 * The fallback logger: stderr for `warning`/`error`, silence for everything
 * else. See the module note on why stdout is never touched by default.
 */
export const silentLogger: Logger = {
  info: () => {},
  success: () => {},
  debug: () => {},
  warning: (...args) =>
    process.stderr.write(`warning: ${neutraliseRunnerCommands(format(args))}\n`),
  error: (...args) => process.stderr.write(`error: ${neutraliseRunnerCommands(format(args))}\n`),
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
 * Text the packages log is routinely made of something from outside: a subprocess's
 * stderr, a checked-out file's name, an error message that quotes either. Whatever logger
 * the host installed prints its lines raw, so a line that starts `::` would be a workflow
 * command to the runner. Strings are therefore defused here, once, rather than at each of
 * the call sites that could forget; an `Error` or other value is the host logger's to
 * format, as before. A host that wants to write a command does so through its own logger.
 */
function defused(args: unknown[]): unknown[] {
  return args.map((arg) => (typeof arg === "string" ? neutraliseRunnerCommands(arg) : arg));
}

/**
 * The façade every package logs through. Each call resolves the current logger
 * at call time, so a host that installs its logger after a module has already
 * been imported still captures that module's output.
 */
export const log: Logger = {
  info: (...args) => current.info(...defused(args)),
  warning: (...args) => current.warning(...defused(args)),
  error: (...args) => current.error(...defused(args)),
  success: (...args) => current.success(...defused(args)),
  debug: (...args) => current.debug(...defused(args)),
};
