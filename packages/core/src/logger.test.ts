import { afterEach, describe, expect, it, vi } from "vitest";
import { log, quoteForLog, setLogger, silentLogger } from "./logger.ts";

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
