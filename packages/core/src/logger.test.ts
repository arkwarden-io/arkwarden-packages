import { afterEach, describe, expect, it, vi } from "vitest";
import { log, neutraliseRunnerCommands, quoteForLog, setLogger, silentLogger } from "./logger.ts";

afterEach(() => {
  setLogger(undefined);
  vi.restoreAllMocks();
});

function fakeLogger() {
  return {
    info: vi.fn(),
    warning: vi.fn(),
    error: vi.fn(),
    success: vi.fn(),
    debug: vi.fn(),
  };
}

describe("log façade", () => {
  it("forwards every level to the installed logger", () => {
    const logger = fakeLogger();
    setLogger(logger);

    log.info("i");
    log.warning("w");
    log.error("e");
    log.success("s");
    log.debug("d");

    expect(logger.info).toHaveBeenCalledWith("i");
    expect(logger.warning).toHaveBeenCalledWith("w");
    expect(logger.error).toHaveBeenCalledWith("e");
    expect(logger.success).toHaveBeenCalledWith("s");
    expect(logger.debug).toHaveBeenCalledWith("d");
  });

  it("resolves the logger at CALL time, not at import time", () => {
    // The ordering that matters in practice: a package module is imported (and
    // may capture `log`) long before the host gets round to installing its
    // logger. Binding at import time would silently swallow that module's output.
    const first = fakeLogger();
    const second = fakeLogger();
    setLogger(first);
    setLogger(second);

    log.info("after swap");

    expect(first.info).not.toHaveBeenCalled();
    expect(second.info).toHaveBeenCalledWith("after swap");
  });

  it("restores the silent default when unset", () => {
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const logger = fakeLogger();
    setLogger(logger);
    setLogger(undefined);

    log.warning("careful");

    expect(logger.warning).not.toHaveBeenCalled();
    expect(stderr).toHaveBeenCalledWith("warning: careful\n");
  });
});

describe("silentLogger", () => {
  it("never writes to stdout — stdout is the JSON-RPC channel in a stdio server", () => {
    const stdout = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);

    silentLogger.info("chatter");
    silentLogger.success("chatter");
    silentLogger.debug("chatter");
    silentLogger.warning("problem");
    silentLogger.error("problem");

    expect(stdout).not.toHaveBeenCalled();
  });

  it("writes warnings and errors to stderr", () => {
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);

    silentLogger.warning("careful");
    silentLogger.error("broken");

    expect(stderr).toHaveBeenCalledWith("warning: careful\n");
    expect(stderr).toHaveBeenCalledWith("error: broken\n");
  });

  it("formats Errors and objects rather than printing [object Object]", () => {
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);

    silentLogger.error(new Error("boom"));
    expect(stderr.mock.calls[0]?.[0]).toContain("boom");

    silentLogger.warning({ a: 1 });
    expect(stderr.mock.calls[1]?.[0]).toContain('{"a":1}');
  });
});

describe("silentLogger formatting never throws", () => {
  it("falls back to String for a cycle, a BigInt and a function", () => {
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expect(() => silentLogger.warning(cyclic)).not.toThrow();
    expect(() => silentLogger.warning(10n)).not.toThrow();
    expect(() => silentLogger.warning(() => 1)).not.toThrow();
    expect(stderr.mock.calls[1]?.[0]).toContain("10");
    stderr.mockRestore();
  });
});

describe("quoteForLog", () => {
  it("keeps a value on one line and quotes it", () => {
    expect(quoteForLog("pnpm@11.1.1")).toBe('"pnpm@11.1.1"');
    const hostile = "a\n::add-mask::x\r\n::warning::y\u2028::z\u0085\u0000";
    const out = quoteForLog(hostile);
    expect(out).not.toMatch(/[\r\n\u2028\u2029\u0085]/);
    expect(out.includes("\u0000")).toBe(false);
    expect(out).toContain("::add-mask::x");
    expect(JSON.parse(out.replace(/\\u0085/g, "\u0085"))).toBe(hostile);
  });

  it("cuts a long value and accepts a non-string", () => {
    expect(quoteForLog("a".repeat(500), 10)).toBe(`"${"a".repeat(10)}…"`);
    expect(quoteForLog({ a: 1 })).toBe('"[object Object]"');
  });
});

/** whether .NET's `Char.IsWhiteSpace`, which the runner trims with, is true for a UTF-16 unit */
function runnerTrims(code: number): boolean {
  return (
    (code >= 0x09 && code <= 0x0d) ||
    (code >= 0x1c && code <= 0x20) ||
    code === 0x85 ||
    code === 0xa0 ||
    code === 0x1680 ||
    (code >= 0x2000 && code <= 0x200a) ||
    [0x2028, 0x2029, 0x202f, 0x205f, 0x3000].includes(code)
  );
}

/** the lines a GitHub or Azure runner would take as a command */
function commandLines(text: string): string[] {
  return text.split(/\r\n|\r|\n|\u2028|\u2029/).filter((line) => {
    let start = 0;
    while (start < line.length && runnerTrims(line.charCodeAt(start))) start++;
    return /^(?:::|##\[)/.test(line.slice(start)) || /##vso\[/i.test(line);
  });
}

describe("neutraliseRunnerCommands", () => {
  // every character .NET trims that a runner would then read `::` after
  const leaders = [
    "",
    " ",
    "\t",
    "\u00a0",
    "\u2003",
    "\u0085",
    "\u001c",
    "\u001f",
    "\u3000",
    "\ufeff",
  ];

  it.each(leaders)("defuses a command after the leader %j", (leader) => {
    const out = neutraliseRunnerCommands(`${leader}::add-mask::x\nline\r${leader}##[error]y`);
    expect(commandLines(out)).toEqual([]);
    expect(out).toContain("add-mask::x");
  });

  it("defuses ##vso[ anywhere and leaves a :: in the middle of a line", () => {
    expect(commandLines(neutraliseRunnerCommands("a ##vso[task.x]y"))).toEqual([]);
    expect(neutraliseRunnerCommands("ok ::kept")).toBe("ok ::kept");
  });

  it("defuses ##[ in the middle of a line", () => {
    const out = neutraliseRunnerCommands("+resource ##[add-mask]resource");
    expect(out).not.toContain("##[");
    expect(neutraliseRunnerCommands(out)).toBe(out);
  });

  it("changes nothing the second time", () => {
    const once = neutraliseRunnerCommands("\u0085::stop-commands::t\n  ::error::e");
    expect(neutraliseRunnerCommands(once)).toBe(once);
  });

  it.each([
    ["LF", "\n"],
    ["CR", "\r"],
    ["CRLF", "\r\n"],
    ["LS", " "],
    ["PS", " "],
  ])("defuses a command after indentation following a %s line break", (_name, eol) => {
    const out = neutraliseRunnerCommands(`before${eol}  \t::error::e${eol}${eol} ##[warning]w`);
    expect(out).toContain(`${eol}  \t​::error::e`);
    expect(out).toContain(`${eol} ##​[warning]w`);
  });

  // a wall-clock ceiling: a loaded runner can miss it once, a regression misses it every time
  it("scans a long run of blank lines in linear time", { retry: 2 }, () => {
    for (const eol of ["\n", "\r\n", "\r", "\n \n\t"]) {
      const started = performance.now();
      // blank lines that never reach a command are what a backtracking scan rescans from each line start
      const out = neutraliseRunnerCommands(`${eol.repeat(200_000)}x`);
      expect(performance.now() - started).toBeLessThan(100);
      expect(out.length).toBe(eol.length * 200_000 + 1);
    }
  });
});

describe("log defuses runner commands for whatever logger is installed", () => {
  afterEach(() => setLogger(undefined));

  it("in string arguments, for every level, and leaves other values alone", () => {
    const seen: unknown[][] = [];
    const record = (...args: unknown[]) => void seen.push(args);
    setLogger({ info: record, warning: record, error: record, success: record, debug: record });
    const hostile = "git status\n\t::add-mask::x\n\u0085::error::y";
    for (const level of ["info", "warning", "error", "success", "debug"] as const)
      log[level](hostile, 7, { a: 1 });
    expect(seen).toHaveLength(5);
    for (const [text, n, obj] of seen) {
      expect(commandLines(String(text))).toEqual([]);
      expect(String(text)).toContain("add-mask::x");
      expect([n, obj]).toEqual([7, { a: 1 }]);
    }
  });

  it("in the default logger's stderr", () => {
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    silentLogger.error("failed:\n\u0085::add-mask::x");
    expect(commandLines(String(stderr.mock.calls[0]?.[0]))).toEqual([]);
    stderr.mockRestore();
  });
});
