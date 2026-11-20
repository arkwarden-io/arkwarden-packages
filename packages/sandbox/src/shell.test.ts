import { _resetRegisteredSecrets, registerSecret } from "@infraweaver-io/core/redact";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  $,
  DEFAULT_MAX_BUFFER,
  DEFAULT_TIMEOUT_MS,
  GIT_CONFIG_ISOLATION_ENV,
  gitExec,
} from "./shell.ts";

// these tests spawn real subprocesses on purpose: `$` is the primitive under
// every git/checkout/guardrail call, and its failure modes (timeout, output
// cap, secret stripping) only exist at the real process boundary. node is
// invoked via process.execPath so resolution never depends on PATH surviving
// the restricted env filter.
//
// on Windows a child spawned with the restricted (allowlist) env lacks
// SystemRoot, which breaks node's startup — pass it back in explicitly via the
// custom-env mode (merged with the restricted base, so filtering still applies).
const windowsBase: Record<string, string> = process.env.SystemRoot
  ? { SystemRoot: process.env.SystemRoot }
  : {};

function node(script: string, options?: Parameters<typeof $>[2]): string {
  return $(process.execPath, ["-e", script], {
    log: false,
    env: windowsBase,
    ...options,
  });
}

describe("$ masks secrets in what it writes and throws", () => {
  afterEach(() => _resetRegisteredSecrets());

  it("masks a registered secret in the error message, the arguments and the echoed output", () => {
    registerSecret("hunter2-opaque-credential");
    let message = "";
    try {
      $(
        process.execPath,
        ["-e", "console.error('bad hunter2-opaque-credential'); process.exit(2)"],
        {
          log: false,
          env: windowsBase,
        },
      );
    } catch (e) {
      message = (e as Error).message;
    }
    expect(message).toContain("exit code 2");
    expect(message).not.toContain("hunter2-opaque-credential");
  });

  it("masks a registered secret in the output it writes to the host's stderr", () => {
    registerSecret("hunter2-opaque-credential");
    const write = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    try {
      $(process.execPath, ["-e", "console.log('token hunter2-opaque-credential')"], {
        env: windowsBase,
      });
      const written = write.mock.calls.map((c) => String(c[0])).join("");
      expect(written).toContain("token");
      expect(written).not.toContain("hunter2-opaque-credential");
    } finally {
      write.mockRestore();
    }
  });
});

describe("$ subprocess primitive", () => {
  it("returns trimmed stdout on success", () => {
    expect(node("console.log('  hello  ')")).toBe("hello");
  });

  it("throws with the exit code and stderr detail on failure", () => {
    expect(() => node("console.error('boom'); process.exit(3)")).toThrowError(
      /exit code 3(.|\n)*boom/,
    );
  });

  it("includes stdout diagnostics in the failure detail (git writes context to stdout)", () => {
    expect(() => node("console.log('conflict in file.tf'); process.exit(1)")).toThrowError(
      /conflict in file\.tf/,
    );
  });

  it("invokes onError instead of throwing and still returns captured stdout", () => {
    const onError = vi.fn();
    const out = node("console.log('partial'); process.exit(2)", { onError });
    expect(out).toBe("partial");
    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({ status: 2, stdout: expect.stringContaining("partial") }),
    );
  });

  it("kills a stalled child at timeoutMs and names the timeout", () => {
    expect(() => node("setInterval(() => {}, 1000)", { timeoutMs: 300 })).toThrowError(
      /timed out after 300ms/,
    );
  });

  it("fails with a named cap error when output exceeds maxBuffer", () => {
    expect(() =>
      node("process.stdout.write('x'.repeat(2 * 1024 * 1024))", { maxBuffer: 64 * 1024 }),
    ).toThrowError(/output exceeded the 65536-byte cap/);
  });

  it("calls onError and still throws on a timeout, so a cut-off result is never returned", () => {
    const onError = vi.fn();
    expect(() =>
      node("process.stdout.write('half'); setInterval(() => {}, 1000)", {
        timeoutMs: 300,
        onError,
      }),
    ).toThrowError(/timed out after 300ms/);
    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({ status: -1, error: "ETIMEDOUT" }),
    );
  });

  it("calls onError and still throws when output exceeds maxBuffer", () => {
    const onError = vi.fn();
    expect(() =>
      node("process.stdout.write('x'.repeat(2 * 1024 * 1024))", {
        maxBuffer: 64 * 1024,
        onError,
      }),
    ).toThrowError(/output exceeded the 65536-byte cap/);
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ error: "ENOBUFS" }));
  });

  it.skipIf(process.platform === "win32")(
    "kills a child that ignores SIGTERM at timeoutMs instead of waiting for it",
    () => {
      const started = Date.now();
      expect(() =>
        node("process.on('SIGTERM', () => {}); setTimeout(() => {}, 5000)", { timeoutMs: 300 }),
      ).toThrowError(/timed out/);
      expect(Date.now() - started).toBeLessThan(3000);
    },
  );

  it("has generous defaults (10 min wall clock, 64 MiB output)", () => {
    // pinned so a future "tidy-up" can't silently reintroduce node's 1 MiB
    // spawnSync default that truncated big-PR diffs.
    expect(DEFAULT_TIMEOUT_MS).toBe(600_000);
    expect(DEFAULT_MAX_BUFFER).toBe(64 * 1024 * 1024);
  });

  it("strips secret-bearing env vars from the child by default (restricted mode)", () => {
    process.env.FAKE_EXFIL_TOKEN = "sekrit";
    try {
      const out = node("console.log(process.env.FAKE_EXFIL_TOKEN || 'ABSENT')");
      expect(out).toBe("ABSENT");
    } finally {
      delete process.env.FAKE_EXFIL_TOKEN;
    }
  });

  it("denies secret-bearing vars even under env: 'inherit' (denylist, not allowlist)", () => {
    // "inherit" widens the command surface, not the credential surface: it is
    // a denylist over the full env that still removes secret-bearing names.
    process.env.FAKE_EXFIL_TOKEN = "sekrit";
    try {
      const out = $(
        process.execPath,
        ["-e", "console.log(process.env.FAKE_EXFIL_TOKEN || 'ABSENT')"],
        { log: false, env: "inherit" },
      );
      expect(out).toBe("ABSENT");
    } finally {
      delete process.env.FAKE_EXFIL_TOKEN;
    }
  });
});

describe("gitExec", () => {
  it("isolates git from the user and system config", () => {
    expect(GIT_CONFIG_ISOLATION_ENV).toMatchObject({
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_COUNT: "0",
      GIT_CONFIG_PARAMETERS: "",
    });
    expect(Object.isFrozen(GIT_CONFIG_ISOLATION_ENV)).toBe(true);
  });

  it("runs git and reports its output", () => {
    expect(gitExec(["--version"], { log: false })).toMatch(/^git version/);
  });

  it("passes safe.directory on the command line for the working directory", () => {
    expect(gitExec(["config", "--get-all", "safe.directory"], { log: false })).toBe(process.cwd());
  });
});
