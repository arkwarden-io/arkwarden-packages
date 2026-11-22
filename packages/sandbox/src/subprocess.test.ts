import { performance } from "node:perf_hooks";
import { describe, expect, it } from "vitest";
import { SpawnTimeoutError, spawn, TailBuffer } from "./subprocess.ts";

describe("spawn error path", () => {
  it("surfaces ENOENT-style spawn failures in stderr so callers can diagnose", async () => {
    // before this regression-test's fix, spawn resolved with exitCode=1 and
    // an empty stderr buffer when the command itself couldn't start —
    // lifecycle hook warnings then said "output: (empty)" and users had no
    // way to tell a broken script from a flaky one.
    const result = await spawn({
      cmd: "/nonexistent-command-for-spawn-test-xyz",
      args: [],
      env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "" },
      activityTimeout: 0,
    });

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("/nonexistent-command-for-spawn-test-xyz");
    expect(result.stderr).toMatch(/ENOENT|not found/i);
  });

  it("clears the SIGKILL escalator when a timed-out child exits cleanly from SIGTERM", async () => {
    // regression: the overall-timeout path did
    //   setTimeout(() => { if (!child.killed) child.kill("SIGKILL") }, 5000)
    // without capturing the timer id. if the child responded to SIGTERM and
    // `close` fired promptly, the SIGKILL escalator stayed in the event loop
    // for up to 5 seconds — delaying any clean shutdown by that long.
    const beforeHandles = process.getActiveResourcesInfo().filter((r) => r === "Timeout").length;

    // a bare setTimeout keeps the child alive without trapping TERM, so the
    // default action (terminate) fires immediately — `close` lands within ms
    // of the kill, giving us the orphaned-escalator window the bug would have
    // triggered. node via process.execPath so the test also runs on Windows
    // checkouts, where `sleep` is not on PATH.
    const result = await spawn({
      cmd: process.execPath,
      args: ["-e", "setTimeout(() => {}, 30000);"],
      env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "" },
      activityTimeout: 0,
      timeout: 200,
    }).catch((err) => err);

    // timed out, so we get the SpawnTimeoutError
    expect(result).toBeInstanceOf(Error);

    // the SIGKILL escalator (and any other timer spawn() owned) must be
    // cleared by the time the promise settles — active timer count should
    // not have grown past the pre-spawn baseline.
    const afterHandles = process.getActiveResourcesInfo().filter((r) => r === "Timeout").length;
    expect(afterHandles).toBeLessThanOrEqual(beforeHandles);
  });

  // POSIX-only: exercises SIGKILL propagation across a process group (detached
  // setsid + negative-pid kill). Windows has no process groups or POSIX signals,
  // so the grouped-kill path can't be observed here; it ships and runs on Linux CI.
  it.skipIf(process.platform === "win32")(
    "killGroup: true propagates SIGKILL to grandchildren so close fires promptly",
    async () => {
      // regression: an agent binary shipped as a Node shim spawnSyncs the native
      // binary with stdio:"inherit". without killGroup, child.kill("SIGKILL")
      // hit only the shim — the native binary was reparented to PID 1, kept
      // holding our stdout pipe via the inherited fds, and `child.on("close")`
      // never fired (because pipes stayed open). an outer safety-net timer
      // eventually rejected the promise, but the grandchild kept running until
      // the CI job-level timeout. this test replicates the shape with bash + a
      // backgrounded sleep grandchild: with killGroup, close fires promptly
      // after SIGKILL; without it, the parent would wait for sleep to exit (30s).
      //
      // the activity-check interval is fixed at 5s so the earliest the kill
      // can fire is ~5s after start. budget 15s end-to-end.
      const before = performance.now();
      const result = await spawn({
        cmd: "bash",
        args: ["-c", "sleep 30 & wait"],
        env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "" },
        activityTimeout: 1000,
        killGroup: true,
      }).catch((err) => err);
      const elapsed = performance.now() - before;

      expect(result).toBeInstanceOf(Error);
      // 10s ceiling: 5s activity-check tick + signal delivery. a regression
      // here (no killGroup) would hang for the full 30s sleep.
      expect(elapsed).toBeLessThan(10_000);
    },
    20_000,
  );

  // POSIX-only: a background grandchild is what keeps the pipe open after the child is gone.
  describe.skipIf(process.platform === "win32")(
    "a killed child whose grandchild holds the pipe",
    () => {
      const env = { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "" };
      /** The grandchild's pid, announced on stdout before the wait, so the test can clean it up. */
      const pidOf = (stdout: string): number => Number(/^(\d+)$/m.exec(stdout)?.[1]);
      const reap = (pid: number): void => {
        try {
          process.kill(pid, "SIGKILL");
        } catch {
          /* already gone */
        }
      };

      it("rejects soon after a timeout without killGroup, instead of waiting for the grandchild", async () => {
        const before = performance.now();
        const err = await spawn({
          cmd: "sh",
          args: ["-c", "sleep 20 & echo $!; echo started; wait"],
          env,
          timeout: 300,
        }).catch((e) => e);
        const elapsed = performance.now() - before;
        reap(pidOf((err as SpawnTimeoutError).stdout));

        expect(err).toBeInstanceOf(SpawnTimeoutError);
        expect((err as Error).message).toContain("timed out after 300ms");
        // the output written before the kill is kept
        expect((err as SpawnTimeoutError).stdout).toContain("started");
        // before the fix this waited for the 20 s sleep to end
        expect(elapsed).toBeLessThan(3000);
      }, 15_000);

      it("settles after the SIGKILL escalation when the child ignores SIGTERM", async () => {
        const before = performance.now();
        const err = await spawn({
          cmd: "sh",
          args: ["-c", "trap '' TERM; sleep 30 & echo $!; wait; sleep 30"],
          env,
          timeout: 300,
        }).catch((e) => e);
        const elapsed = performance.now() - before;
        reap(pidOf((err as SpawnTimeoutError).stdout));

        expect(err).toBeInstanceOf(SpawnTimeoutError);
        // the SIGKILL goes out after the 5 s grace; the sleeping grandchild must not add 30 s
        expect(elapsed).toBeLessThan(9000);
      }, 20_000);

      it("rejects with the abort reason soon after an abort", async () => {
        const controller = new AbortController();
        const before = performance.now();
        let seen = "";
        const pending = spawn({
          cmd: "sh",
          args: ["-c", "sleep 20 & echo $!; wait"],
          env,
          abortSignal: controller.signal,
          onStdout: (chunk) => {
            seen += chunk;
          },
        }).catch((e) => e);
        setTimeout(() => controller.abort(new Error("stop now")), 300);
        const err = await pending;
        const elapsed = performance.now() - before;

        expect((err as Error).message).toBe("stop now");
        reap(pidOf(seen));
        expect(elapsed).toBeLessThan(3000);
      }, 15_000);

      describe("a child that exits first, leaving a grandchild on the pipe", () => {
        // the child is gone before the kill, so there is no `exit` to arm the drain after it
        const args = ["-c", "sleep 20 & echo $!; exit 0"];

        it("rejects soon after the overall timeout", async () => {
          const before = performance.now();
          const err = await spawn({ cmd: "sh", args, env, timeout: 600 }).catch((e) => e);
          const elapsed = performance.now() - before;
          reap(pidOf((err as SpawnTimeoutError).stdout));

          expect(err).toBeInstanceOf(SpawnTimeoutError);
          expect((err as Error).message).toContain("timed out after 600ms");
          expect(elapsed).toBeLessThan(4000);
        }, 15_000);

        it("rejects soon after the idle timeout", async () => {
          const before = performance.now();
          const err = await spawn({ cmd: "sh", args, env, activityTimeout: 400 }).catch((e) => e);
          const elapsed = performance.now() - before;
          reap(pidOf((err as SpawnTimeoutError).stdout));

          expect(err).toBeInstanceOf(SpawnTimeoutError);
          expect((err as Error).message).toContain("activity timeout");
          expect(elapsed).toBeLessThan(4000);
        }, 15_000);

        it("rejects soon after an abort", async () => {
          const controller = new AbortController();
          const before = performance.now();
          let seen = "";
          const pending = spawn({
            cmd: "sh",
            args,
            env,
            abortSignal: controller.signal,
            onStdout: (chunk) => {
              seen += chunk;
            },
          }).catch((e) => e);
          setTimeout(() => controller.abort(new Error("stop now")), 600);
          const err = await pending;
          const elapsed = performance.now() - before;
          reap(pidOf(seen));

          expect((err as Error).message).toBe("stop now");
          expect(elapsed).toBeLessThan(4000);
        }, 15_000);
      });

      it("still waits for the streams when the child exits on its own", async () => {
        // no kill was involved, so the output a grandchild writes after the child is gone still counts
        const result = await spawn({
          cmd: "sh",
          args: ["-c", "(sleep 0.5; echo late) & echo early"],
          env,
        });
        expect(result.stdout).toContain("early");
        expect(result.stdout).toContain("late");
      });
    },
  );

  it('retain:"tail" caps stderr at maxRetainedBytes and prepends a truncation sentinel', async () => {
    // regression: unbounded `stderrBuffer += chunk` previously crashed the
    // wrapper with `RangeError: Invalid string length` once V8's ~1 GiB
    // kMaxLength was breached on long-lived agent runs. the fix caps retention
    // with a TailBuffer; this test exercises the cap end-to-end by emitting
    // ~2 MiB of stderr against a 256 KiB ceiling and asserts the wrapper does
    // not crash, the result is bounded, and the sentinel is present so
    // downstream consumers can detect the truncation.
    const result = await spawn({
      cmd: process.execPath,
      // print ~2 MiB to stderr — a reliable byte budget well above the
      // 256 KiB cap below. exit only after the write flushes.
      args: ["-e", "process.stderr.write(Buffer.alloc(2097152, 65), () => process.exit(0));"],
      env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "" },
      activityTimeout: 0,
      maxRetainedBytes: 256 * 1024,
    });

    expect(result.exitCode).toBe(0);
    expect(result.stderr).toMatch(/truncated by retain:tail cap/);
    expect(result.stderr.length).toBeLessThan(256 * 1024 + 200);
  }, 15_000);

  it('retain:"none" returns empty stdout/stderr regardless of child output', async () => {
    // long-lived agent callers drain via onStdout/onStderr and never read
    // result.stdout/result.stderr — they pass retain:"none" to skip the
    // per-chunk concatenation entirely. assert that contract: empty strings
    // out, but onStdout still fires.
    const chunks: string[] = [];
    const result = await spawn({
      cmd: process.execPath,
      args: ["-e", "console.log('hello'); console.error('world');"],
      env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "" },
      activityTimeout: 0,
      retain: "none",
      onStdout: (chunk) => chunks.push(chunk),
    });

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe("");
    expect(result.stderr).toBe("");
    expect(chunks.join("")).toContain("hello");
  });

  it('retain defaults to "tail" so short-lived callers keep failure-surfacing snapshots', async () => {
    // lock the default explicitly. git auth, package installs, and lifecycle
    // hooks all rely on `result.stderr` being non-empty on failure — flipping
    // the default to "none" would silently break their error messages while
    // all other tests in this file kept passing.
    const result = await spawn({
      cmd: process.execPath,
      args: ["-e", "process.stderr.write('diagnostic-output', () => process.exit(7));"],
      env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "" },
      activityTimeout: 0,
    });

    expect(result.exitCode).toBe(7);
    expect(result.stderr).toBe("diagnostic-output");
  });

  describe("abortSignal", () => {
    it("kills the child and rejects with the caller's reason", async () => {
      // the seam a per-run token quota uses: the activity timer bounds
      // IDLENESS, and the runs this stops are the ones that never go idle.
      const controller = new AbortController();
      const reason = new Error("run token quota exhausted");
      // abort on the child's FIRST output rather than on a wall-clock delay:
      // under a loaded parallel test run, child startup alone can outlast a
      // fixed timer and the abort would land before there was a process.
      const err = await spawn({
        cmd: process.execPath,
        // keeps producing output, so the activity timer would never fire
        args: ["-e", "setInterval(() => console.log('tick'), 10);"],
        env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "" },
        activityTimeout: 0,
        retain: "none",
        onStdout: () => controller.abort(reason),
        abortSignal: controller.signal,
      }).catch((e) => e);

      expect(err).toBe(reason);
    }, 30_000);

    /**
     * The abort kills the child, so the child stops producing output. If the
     * abort reason were not checked first, a slow close would be reported as
     * an activity timeout and bury the real cause.
     */
    it("reports the abort reason, never a derived activity timeout", async () => {
      const controller = new AbortController();
      const reason = new Error("quota-abort-not-a-hang");
      controller.abort(reason);

      const err = await spawn({
        cmd: process.execPath,
        args: ["-e", "setTimeout(() => {}, 5000);"],
        env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "" },
        activityTimeout: 50,
        retain: "none",
        abortSignal: controller.signal,
      }).catch((e) => e);

      expect(err).toBe(reason);
      expect(String(err)).not.toMatch(/activity timeout/i);
    }, 15_000);

    it("leaves an unaborted run completely untouched", async () => {
      const controller = new AbortController();
      const result = await spawn({
        cmd: process.execPath,
        args: ["-e", "console.log('fine');"],
        env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "" },
        activityTimeout: 0,
        abortSignal: controller.signal,
      });
      expect(result.exitCode).toBe(0);
      expect(result.stdout).toContain("fine");
    });
  });

  const env = { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "" };

  describe("timeouts and stdin, against children that misbehave", () => {
    it.skipIf(process.platform === "win32")(
      "escalates to SIGKILL for a child that ignores SIGTERM, without killGroup",
      async () => {
        const started = performance.now();
        const err = await spawn({
          cmd: process.execPath,
          args: ["-e", "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000);"],
          env,
          activityTimeout: 0,
          timeout: 300,
          killGraceMs: 200,
        }).catch((e) => e);
        expect(err).toBeInstanceOf(SpawnTimeoutError);
        // 300 ms to the timeout, 200 ms of grace, then SIGKILL: settled, not hung
        expect(performance.now() - started).toBeLessThan(4000);
      },
      10_000,
    );

    it.skipIf(process.platform === "win32")(
      "escalates to SIGKILL for a child that ignores SIGTERM, with killGroup",
      async () => {
        const err = await spawn({
          cmd: process.execPath,
          args: ["-e", "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000);"],
          env,
          activityTimeout: 0,
          timeout: 300,
          killGraceMs: 200,
          killGroup: true,
        }).catch((e) => e);
        expect(err).toBeInstanceOf(SpawnTimeoutError);
      },
      10_000,
    );

    it("ends stdin when no input is given, so a child that reads to EOF finishes", async () => {
      const read =
        "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>console.log('eof:'+d.length));";
      for (const input of [undefined, ""]) {
        const result = await spawn({
          cmd: process.execPath,
          args: ["-e", read],
          env,
          activityTimeout: 0,
          timeout: 10_000,
          ...(input === undefined ? {} : { input }),
        });
        expect(result.stdout.trim()).toBe("eof:0");
      }
    });

    it("still delivers input and then ends stdin", async () => {
      const read = "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>console.log('got:'+d));";
      const result = await spawn({
        cmd: process.execPath,
        args: ["-e", read],
        env,
        activityTimeout: 0,
        timeout: 10_000,
        input: "hello",
      });
      expect(result.stdout.trim()).toBe("got:hello");
    });

    it("counts stderr as activity, so a child that only logs to stderr is not killed as idle", async () => {
      const script =
        "let n=0;const t=setInterval(()=>{console.error('tick');if(++n===5){clearInterval(t)}},300);";
      const result = await spawn({
        cmd: process.execPath,
        args: ["-e", script],
        env,
        activityTimeout: 800,
      });
      expect(result.exitCode).toBe(0);
      expect(result.stderr).toContain("tick");
    });

    it("does not count stderr when stderrIsActivity is false", async () => {
      const err = await spawn({
        cmd: process.execPath,
        args: ["-e", "setInterval(()=>console.error('noise'),200);"],
        env,
        activityTimeout: 800,
        stderrIsActivity: false,
      }).catch((e) => e);
      expect(err).toBeInstanceOf(SpawnTimeoutError);
      expect(err.code).toBe("E_SPAWN_ACTIVITY_TIMEOUT");
    });

    it("does not arm the idle timer when stdout is not a pipe and stderr is not counted", async () => {
      const result = await spawn({
        cmd: process.execPath,
        args: ["-e", "setTimeout(()=>{},1500);"],
        env,
        activityTimeout: 400,
        stdio: ["ignore", "ignore", "pipe"],
        stderrIsActivity: false,
      });
      expect(result.exitCode).toBe(0);
    });

    it("attaches what the child printed to the timeout error", async () => {
      const err = await spawn({
        cmd: process.execPath,
        args: ["-e", "console.log('before');console.error('warned');setInterval(()=>{},1000);"],
        env,
        activityTimeout: 0,
        timeout: 800,
      }).catch((e) => e);
      expect(err).toBeInstanceOf(SpawnTimeoutError);
      expect(err.stdout).toContain("before");
      expect(err.stderr).toContain("warned");
    });
  });

  it("TailBuffer keeps exactly the last `cap` units however the appends are split", () => {
    const whole = "0123456789abcdefghijklmnopqrstuvwxyz";
    for (const step of [1, 3, 7, 36]) {
      const buf = new TailBuffer(10);
      for (let i = 0; i < whole.length; i += step) buf.append(whole.slice(i, i + step));
      expect(buf.toString()).toContain("QRSTUVWXYZ".toLowerCase());
      expect(buf.toString().endsWith("\nqrstuvwxyz")).toBe(true);
    }
  });

  it("TailBuffer drops oldest bytes once the cap is exceeded", () => {
    const buf = new TailBuffer(10);
    buf.append("0123456789");
    expect(buf.toString()).toBe("0123456789");
    buf.append("abcde");
    // 0-9 plus abcde = 15 chars; cap is 10, so we keep the last 10 = "56789abcde"
    expect(buf.toString()).toMatch(/truncated by retain:tail cap/);
    expect(buf.toString()).toContain("56789abcde");
  });

  // POSIX-only: kills the child with SIGKILL and asserts the signal surfaces in
  // the failure. Windows can't deliver POSIX signals, so the close event carries
  // no signal name here; the behaviour ships and is exercised on Linux CI.
  it.skipIf(process.platform === "win32")(
    "reports signal-killed subprocesses as failures, not success",
    async () => {
      // regression: before the fix, `child.on("close", (exitCode) => ...)`
      // discarded the signal parameter and `exitCode || 0` coerced the
      // node-delivered null to 0. lifecycle hooks killed by OOM, segfault,
      // or external SIGTERM were silently reported as exit code 0, and the
      // caller's `if (result.exitCode !== 0)` skipped the warning — so callers
      // proceeded as if setup/post-checkout/prepush had succeeded.
      const result = await spawn({
        cmd: "bash",
        args: ["-c", "kill -KILL $$"],
        env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "" },
        activityTimeout: 0,
      });

      expect(result.exitCode).not.toBe(0);
      expect(result.stderr).toMatch(/killed by signal/i);
      expect(result.stderr).toMatch(/SIGKILL/);
    },
  );
});
