import { describe, expect, it, vi } from "vitest";
import { spawn } from "./subprocess.ts";

/**
 * The exit-code branches `subprocess.test.ts` does not reach.
 *
 * A child killed by a signal arrives from Node as (code=null, signal=<name>).
 * Before the branch under test existed, `exitCode || 0` coerced that null to 0
 * and lifecycle hooks that had been OOM-killed reported success — the caller
 * checked `exitCode !== 0` and moved on. The spawn-error and stdin-EPIPE paths
 * are the other two ways a run can fail without ever producing a real exit code.
 */
const node = process.execPath;

describe("spawn — exit codes that are not exit codes", () => {
  // Windows has no signals: `process.kill(pid, "SIGKILL")` terminates the
  // process with a plain exit code 1 and Node reports signal=null, so the
  // (code=null, signal=<name>) branch is unreachable there.
  const posix = process.platform !== "win32";

  it.skipIf(!posix)(
    "reports a signal-killed child as exit 1 with the signal named in stderr, never as success",
    async () => {
      // The child kills ITSELF with SIGKILL so the test is deterministic on every
      // platform and needs no timer race.
      const result = await spawn({
        cmd: node,
        args: ["-e", "process.kill(process.pid, 'SIGKILL')"],
        timeout: 10_000,
      });
      expect(result.exitCode).toBe(1);
      expect(result.stderr).toMatch(/killed by signal SIGKILL/);
    },
  );

  it.skipIf(!posix)("keeps the child's own stderr ahead of the kill note", async () => {
    const result = await spawn({
      cmd: node,
      args: [
        "-e",
        "process.stderr.write('partial output\\n'); process.kill(process.pid, 'SIGKILL')",
      ],
      timeout: 10_000,
    });
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toMatch(/partial output/);
    expect(result.stderr.indexOf("partial output")).toBeLessThan(
      result.stderr.indexOf("killed by signal"),
    );
  });

  it("passes a non-zero exit code through untouched", async () => {
    const result = await spawn({ cmd: node, args: ["-e", "process.exit(7)"], timeout: 10_000 });
    expect(result.exitCode).toBe(7);
  });
});

describe("spawn — stdin", () => {
  it("delivers `input` to the child's stdin", async () => {
    const result = await spawn({
      cmd: node,
      args: ["-e", "process.stdin.pipe(process.stdout)"],
      input: "hello over stdin",
      timeout: 10_000,
    });
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe("hello over stdin");
  });

  it("survives a child that exits before draining stdin (EPIPE is swallowed, the exit is the signal)", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const result = await spawn({
        cmd: node,
        args: ["-e", "process.exit(3)"],
        // Large enough to exceed the pipe buffer, so the write is still pending
        // when the child is gone.
        input: "x".repeat(4 * 1024 * 1024),
        timeout: 10_000,
      });
      expect(result.exitCode).toBe(3);
    } finally {
      errSpy.mockRestore();
    }
  });

  it("does not write input when stdin is explicitly ignored", async () => {
    const result = await spawn({
      cmd: node,
      args: ["-e", "process.stdout.write('ran')"],
      input: "should be dropped",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 10_000,
    });
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe("ran");
  });
});
