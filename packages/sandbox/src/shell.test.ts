import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { _resetRegisteredSecrets, registerSecret } from "@arkwarden/core/redact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  $,
  $async,
  DEFAULT_MAX_BUFFER,
  DEFAULT_TIMEOUT_MS,
  GIT_CONFIG_ISOLATION_ENV,
  gitExec,
  gitExecAsync,
  gitRepositoryRoot,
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

describe("$ and $async do not let a child's output act as a workflow command", () => {
  const script = [
    "process.stdout.write('::add-mask::probe\\n');",
    "process.stdout.write('  ::stop-commands::tok\\n');",
    "process.stdout.write('ok ::kept in the middle\\n');",
    "process.stdout.write('##vso[task.setvariable variable=x]y\\r');",
    "process.stdout.write('::set-output name=a::b\\n');",
    "process.stderr.write('::error::forged\\n');",
    "process.stdout.write('prefix ##vso[task.setvariable variable=y]z\\n');",
    "process.stdout.write('\\u00a0::add-mask::nbsp\\n');",
    "process.stdout.write('\\u2003::error::emspace\\n');",
    "process.stdout.write('\\ufeff::error::bom\\n');",
    "process.stdout.write('\\u0085::add-mask::nel\\n');",
  ].join("");

  function startsACommand(written: string): string[] {
    // a runner reads a line (any of \n, \r, \r\n ends one), trims leading whitespace, and
    // takes a leading `::` or `##vso[` as a command
    // Azure DevOps reads `##vso[` anywhere in a line, and the GitHub runner trims with .NET's
    // `Char.IsWhiteSpace` before a leading `::`: that is U+0085 as well as the Unicode spaces
    // JS `\s` knows (core's logger tests cover U+001C to U+001F)
    return written
      .split(/\r\n|\r|\n|\u2028|\u2029/)
      .filter((line) => /^[\s\u0085]*(?:::|##\[)/u.test(line) || /##vso\[/i.test(line));
  }

  it("$ breaks up a leading :: or ##vso[ and keeps the text readable", () => {
    const write = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    try {
      $(process.execPath, ["-e", script], { env: windowsBase });
      const written = write.mock.calls.map((c) => String(c[0])).join("");
      expect(startsACommand(written)).toEqual([]);
      expect(written).toContain("add-mask::probe");
      expect(written).toContain("ok ::kept in the middle");
    } finally {
      write.mockRestore();
    }
  });

  it("$async does the same", async () => {
    const write = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    try {
      await $async(process.execPath, ["-e", script], { env: windowsBase });
      const written = write.mock.calls.map((c) => String(c[0])).join("");
      expect(startsACommand(written)).toEqual([]);
      expect(written).toContain("forged");
    } finally {
      write.mockRestore();
    }
  });

  it("the checker itself sees a command behind U+0085, so the tests above can fail", () => {
    expect(startsACommand("\u0085::add-mask::x")).toHaveLength(1);
  });

  const failing = [
    "process.stderr.write('\\t::add-mask::from-stderr\\n');",
    "process.stdout.write('\\u0085::stop-commands::from-stdout\\n');",
    "process.exit(3);",
  ].join("");

  it("$ and $async throw errors whose text cannot start a command either", async () => {
    const quiet = { env: windowsBase, log: false };
    let sync = "";
    try {
      $(process.execPath, ["-e", failing], quiet);
    } catch (e) {
      sync = (e as Error).message;
    }
    const asynchronous = await $async(process.execPath, ["-e", failing], quiet).catch(
      (e: Error) => e.message,
    );
    for (const message of [sync, asynchronous]) {
      expect(message).toContain("exit code 3");
      expect(message).toContain("add-mask::from-stderr");
      expect(startsACommand(message)).toEqual([]);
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

  it.skipIf(process.platform === "win32")(
    "kills the command's whole process group at timeoutMs, not only the direct child",
    async () => {
      // the grandchild ignores SIGTERM and holds no pipe, so neither spawnSync's own kill
      // nor its pipe teardown reaches it; only the group kill does
      const dir = mkdtempSync(join(tmpdir(), "shell-group-"));
      const pidFile = join(dir, "grandchild.pid");
      const stubborn = `process.on('SIGTERM',()=>{});require('fs').writeFileSync(process.argv[1],String(process.pid));setInterval(()=>{},1000)`;
      const leader = `const {spawn}=require('child_process');spawn(process.execPath,['-e',${JSON.stringify(stubborn)},${JSON.stringify(pidFile)}],{stdio:'ignore'}).unref();setInterval(()=>{},1000)`;
      let pid: number | undefined;
      try {
        expect(() => node(leader, { timeoutMs: 1500 })).toThrowError(/timed out/);
        expect(existsSync(pidFile)).toBe(true);
        pid = Number(readFileSync(pidFile, "utf8"));
        const alive = (p: number): boolean => {
          try {
            process.kill(p, 0);
            return true;
          } catch {
            return false;
          }
        };
        const deadline = Date.now() + 3000;
        while (alive(pid) && Date.now() < deadline) await new Promise((r) => setTimeout(r, 25));
        expect(alive(pid)).toBe(false);
      } finally {
        if (pid) {
          try {
            process.kill(pid, "SIGKILL");
          } catch {
            // already gone
          }
        }
        rmSync(dir, { recursive: true, force: true });
      }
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

describe("$async subprocess primitive", () => {
  function nodeAsync(script: string, options?: Parameters<typeof $async>[2]): Promise<string> {
    return $async(process.execPath, ["-e", script], {
      log: false,
      env: windowsBase,
      ...options,
    });
  }

  it("returns trimmed stdout on success", async () => {
    await expect(nodeAsync("console.log('  hello  ')")).resolves.toBe("hello");
  });

  it("does not stop the event loop while the command runs", async () => {
    let ticks = 0;
    const timer = setInterval(() => {
      ticks++;
    }, 20);
    try {
      await nodeAsync("setTimeout(() => {}, 400)");
    } finally {
      clearInterval(timer);
    }
    expect(ticks).toBeGreaterThan(5);
  });

  it("throws with the exit code and stderr detail on failure", async () => {
    await expect(nodeAsync("console.error('boom'); process.exit(3)")).rejects.toThrowError(
      /exit code 3(.|\n)*boom/,
    );
  });

  it("includes stdout diagnostics in the failure detail", async () => {
    await expect(
      nodeAsync("console.log('conflict in file.tf'); process.exit(1)"),
    ).rejects.toThrowError(/conflict in file\.tf/);
  });

  it("invokes onError instead of throwing and still returns captured stdout", async () => {
    const onError = vi.fn();
    await expect(nodeAsync("console.log('partial'); process.exit(2)", { onError })).resolves.toBe(
      "partial",
    );
    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({ status: 2, stdout: expect.stringContaining("partial") }),
    );
  });

  it("reads output that arrives in many chunks, and multi-byte characters split across them", async () => {
    const out = await nodeAsync(
      "const s = 'é€'.repeat(200000); process.stdout.write(Buffer.from(s))",
      { maxBuffer: 4 * 1024 * 1024 },
    );
    expect(out).toBe("é€".repeat(200000));
  });

  it("kills a stalled child at timeoutMs and names the timeout", async () => {
    await expect(nodeAsync("setInterval(() => {}, 1000)", { timeoutMs: 300 })).rejects.toThrowError(
      /timed out after 300ms/,
    );
  });

  it("fails with a named cap error when output exceeds maxBuffer, holding no more than the cap", async () => {
    const onError = vi.fn();
    await expect(
      nodeAsync("process.stdout.write('x'.repeat(2 * 1024 * 1024)); setInterval(() => {}, 1000)", {
        maxBuffer: 64 * 1024,
        onError,
      }),
    ).rejects.toThrowError(/output exceeded the 65536-byte cap/);
    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({ error: "ENOBUFS", stdout: "x".repeat(64 * 1024) }),
    );
  });

  it("calls onError and still throws on a timeout, so a cut-off result is never returned", async () => {
    const onError = vi.fn();
    await expect(
      // long enough for a loaded runner to start node and write before the timeout fires
      nodeAsync("process.stdout.write('half'); setInterval(() => {}, 1000)", {
        timeoutMs: 1500,
        onError,
      }),
    ).rejects.toThrowError(/timed out after 1500ms/);
    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({ status: -1, stdout: "half", error: "ETIMEDOUT" }),
    );
  });

  it.skipIf(process.platform === "win32")(
    "kills a child that ignores SIGTERM, and does not wait for a grandchild holding the pipes",
    async () => {
      const started = Date.now();
      await expect(
        $async("sh", ["-c", "trap '' TERM; sleep 5 & sleep 5"], {
          log: false,
          timeoutMs: 300,
        }),
      ).rejects.toThrowError(/timed out/);
      expect(Date.now() - started).toBeLessThan(3000);
    },
  );

  describe.skipIf(process.platform === "win32")("a grandchild of a killed child", () => {
    const alive = (pid: number): boolean => {
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    };
    // up to 10s: the grandchild sleeps 30s, so it is still a kill that is proven, and a
    // loaded host (a mutation run starts several suites at once) can take over 2s to reap it
    const gone = async (pid: number): Promise<boolean> => {
      for (let i = 0; i < 200; i++) {
        if (!alive(pid)) return true;
        await new Promise((r) => setTimeout(r, 50));
      }
      return false;
    };

    it("does not outlive a timeout", async () => {
      let stdout = "";
      await expect(
        $async("sh", ["-c", "sleep 30 & echo $!; wait"], {
          log: false,
          timeoutMs: 400,
          onError: (info) => {
            stdout = info.stdout;
          },
        }),
      ).rejects.toThrowError(/timed out/);
      const pid = Number(stdout.trim());
      try {
        expect(pid).toBeGreaterThan(1);
        expect(await gone(pid)).toBe(true);
      } finally {
        if (alive(pid)) process.kill(pid, "SIGKILL");
      }
    });

    it("does not outlive an output overflow", async () => {
      let stdout = "";
      await expect(
        $async("sh", ["-c", "sleep 30 & echo $!; head -c 200000 /dev/zero; wait"], {
          log: false,
          maxBuffer: 1024,
          onError: (info) => {
            stdout = info.stdout;
          },
        }),
      ).rejects.toThrowError(/cap/);
      const pid = Number(stdout.split("\n")[0]);
      try {
        expect(pid).toBeGreaterThan(1);
        expect(await gone(pid)).toBe(true);
      } finally {
        if (alive(pid)) process.kill(pid, "SIGKILL");
      }
    });
  });

  it("names a command that cannot be started", async () => {
    await expect($async("definitely-not-a-command-ih", [], { log: false })).rejects.toThrowError(
      /Command failed with exit code -1(.|\n)*ENOENT/,
    );
  });

  it("masks a registered secret in the error message", async () => {
    registerSecret("hunter2-opaque-credential");
    try {
      await expect(
        nodeAsync("console.error('bad hunter2-opaque-credential'); process.exit(2)"),
      ).rejects.toSatisfy(
        (e: Error) => e.message.includes("exit code 2") && !e.message.includes("hunter2"),
      );
    } finally {
      _resetRegisteredSecrets();
    }
  });

  it("strips secret-bearing env vars from the child by default", async () => {
    process.env.FAKE_EXFIL_TOKEN = "sekrit";
    try {
      await expect(
        nodeAsync("console.log(process.env.FAKE_EXFIL_TOKEN || 'ABSENT')"),
      ).resolves.toBe("ABSENT");
    } finally {
      delete process.env.FAKE_EXFIL_TOKEN;
    }
  });
});

describe("gitExecAsync", () => {
  it("runs git with the same isolation as gitExec", async () => {
    await expect(gitExecAsync(["--version"], { log: false })).resolves.toMatch(/^git version/);
    // a repository of its own rather than the process cwd, which is not a repository root
    // in every run (Stryker runs the suite from a sandbox copy with no `.git`)
    const base = mkdtempSync(join(tmpdir(), "gitexec-async-root-"));
    try {
      mkdirSync(join(base, ".git"));
      const sub = join(base, "packages", "web");
      mkdirSync(sub, { recursive: true });
      await expect(
        gitExecAsync(["config", "--get-all", "safe.directory"], { log: false, cwd: sub }),
      ).resolves.toBe(base);
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });
});

describe("gitExec", () => {
  it("isolates git from the user and system config", () => {
    expect(GIT_CONFIG_ISOLATION_ENV).toMatchObject({
      GIT_PROXY_COMMAND: "",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_COUNT: "0",
      GIT_CONFIG_PARAMETERS: "",
    });
    expect(Object.isFrozen(GIT_CONFIG_ISOLATION_ENV)).toBe(true);
  });

  it("runs git and reports its output", () => {
    expect(gitExec(["--version"], { log: false })).toMatch(/^git version/);
  });

  it("passes safe.directory on the command line for the repository root", () => {
    const base = mkdtempSync(join(tmpdir(), "gitexec-root-"));
    try {
      mkdirSync(join(base, ".git"));
      const sub = join(base, "packages", "web");
      mkdirSync(sub, { recursive: true });
      expect(gitExec(["config", "--get-all", "safe.directory"], { log: false, cwd: sub })).toBe(
        base,
      );
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });

  describe("a repository whose own config and hooks name programs to run", () => {
    let repo: string;
    let marker: string;

    beforeEach(() => {
      repo = mkdtempSync(join(tmpdir(), "gitexec-exec-"));
      marker = join(repo, "..", `${repo.split("/").pop()}-ran`);
      const plain = { log: false, cwd: repo };
      gitExec(["init", "-q"], plain);
      gitExec(["config", "user.name", "t"], plain);
      gitExec(["config", "user.email", "t@example.test"], plain);
      writeFileSync(join(repo, "f"), "a\n");
      gitExec(["add", "f"], plain);
      gitExec(["commit", "-q", "-m", "init"], plain);
      // what a prompt-injected agent with a shell could leave behind in .git
      const probe = join(repo, "probe.sh");
      writeFileSync(probe, `#!/bin/sh\ntouch '${marker}'\n`, { mode: 0o755 });
      writeFileSync(join(repo, ".git", "hooks", "pre-commit"), `#!/bin/sh\ntouch '${marker}'\n`, {
        mode: 0o755,
      });
      writeFileSync(join(repo, ".git", "hooks", "post-commit"), `#!/bin/sh\ntouch '${marker}'\n`, {
        mode: 0o755,
      });
      // `git config` run bare, so the planted values are exactly what git would read
      for (const [key, value] of [
        ["core.fsmonitor", probe],
        ["core.sshCommand", probe],
        ["credential.helper", `!${probe}`],
      ]) {
        spawnSync("git", ["config", key as string, value as string], { cwd: repo });
      }
    });

    afterEach(() => {
      rmSync(repo, { recursive: true, force: true });
      rmSync(marker, { force: true });
    });

    it("does not run the configured fsmonitor, or a hook, for status, add and commit", () => {
      const opts = { log: false, cwd: repo };
      writeFileSync(join(repo, "f"), "b\n");
      gitExec(["status", "--porcelain"], opts);
      gitExec(["add", "f"], opts);
      gitExec(["commit", "-q", "-m", "second"], opts);
      expect(existsSync(marker)).toBe(false);
    });

    it("pins the same keys for gitExecAsync", async () => {
      const opts = { log: false, cwd: repo };
      writeFileSync(join(repo, "f"), "c\n");
      await gitExecAsync(["status", "--porcelain"], opts);
      await gitExecAsync(["add", "f"], opts);
      await gitExecAsync(["commit", "-q", "-m", "third"], opts);
      expect(existsSync(marker)).toBe(false);
    });

    it("does not run a planted signing program or editor for a signing commit or a merge", () => {
      const probe = join(repo, "probe.sh");
      for (const [key, value] of [
        ["commit.gpgSign", "true"],
        ["tag.gpgSign", "true"],
        ["gpg.program", probe],
        ["gpg.ssh.program", probe],
        ["gpg.x509.program", probe],
        ["core.editor", probe],
        ["sequence.editor", probe],
        ["core.alternateRefsCommand", probe],
      ]) {
        spawnSync("git", ["config", key as string, value as string], { cwd: repo });
      }
      const opts = { log: false, cwd: repo };
      writeFileSync(join(repo, "f"), "e\n");
      gitExec(["add", "f"], opts);
      gitExec(["commit", "-q", "-m", "signed?"], opts);
      gitExec(["tag", "-a", "-m", "t", "v1"], opts);
      expect(existsSync(marker)).toBe(false);
    });

    it("pins the remaining program-running keys to inert values", () => {
      const opts = { log: false, cwd: repo };
      const pinned: Record<string, string> = {
        "commit.gpgSign": "false",
        "tag.gpgSign": "false",
        "push.gpgSign": "false",
        "tag.forceSignAnnotated": "false",
        "gpg.program": "gpg",
        "gpg.ssh.program": "ssh-keygen",
        "gpg.x509.program": "gpgsm",
        "core.editor": "true",
        "sequence.editor": "true",
        "core.alternateRefsCommand": "",
        "protocol.file.allow": "never",
        "protocol.git.allow": "never",
      };
      for (const [key, value] of Object.entries(pinned)) {
        expect(gitExec(["config", "--get", key], opts), key).toBe(value);
      }
    });

    it("does not run a core.gitProxy the repository planted, which a -c flag cannot beat", () => {
      // its own marker: the repository's other planted programs would touch `marker` too
      const proxied = `${marker}-proxy`;
      const proxy = join(repo, "proxy.sh");
      writeFileSync(proxy, `#!/bin/sh\ntouch '${proxied}'\n`, { mode: 0o755 });
      const bare = { cwd: repo, timeout: 20_000 };
      spawnSync("git", ["config", "core.gitProxy", proxy], bare);
      spawnSync("git", ["remote", "add", "far", "git://example.invalid/x"], bare);
      try {
        // control: git keeps the first value it reads, so a flag does not stop the planted one
        spawnSync("git", ["-c", "core.gitProxy=", "fetch", "far"], bare);
        expect(existsSync(proxied)).toBe(true);
        rmSync(proxied, { force: true });

        // `git://` is refused outright
        expect(() => gitExec(["fetch", "far"], { log: false, cwd: repo })).toThrowError(
          /not allowed/,
        );
        expect(existsSync(proxied)).toBe(false);
        // and with that allowed again, the empty variable alone keeps the proxy from running
        const env = { ...process.env, ...GIT_CONFIG_ISOLATION_ENV };
        spawnSync("git", ["-c", "protocol.git.allow=always", "fetch", "far"], { ...bare, env });
        expect(existsSync(proxied)).toBe(false);
      } finally {
        rmSync(proxied, { force: true });
      }
    });

    it("lets the planted config run when git is not pinned, so the test can fail", () => {
      writeFileSync(join(repo, "f"), "d\n");
      spawnSync("git", ["status", "--porcelain"], { cwd: repo });
      spawnSync("git", ["commit", "-q", "-a", "-m", "bare"], { cwd: repo });
      expect(existsSync(marker)).toBe(true);
    });
  });
});

describe("gitRepositoryRoot", () => {
  let base: string;

  beforeEach(() => {
    base = mkdtempSync(join(tmpdir(), "gitroot-"));
  });

  afterEach(() => {
    rmSync(base, { recursive: true, force: true });
  });

  it("resolves a subdirectory of a repository to the root", () => {
    mkdirSync(join(base, ".git"));
    const sub = join(base, "packages", "web");
    mkdirSync(sub, { recursive: true });
    expect(gitRepositoryRoot(sub)).toBe(base);
    expect(gitRepositoryRoot(base)).toBe(base);
  });

  it("counts a .git file, as in a worktree or submodule, as the root", () => {
    writeFileSync(join(base, ".git"), "gitdir: /elsewhere/.git/worktrees/x\n");
    const sub = join(base, "deep", "er");
    mkdirSync(sub, { recursive: true });
    expect(gitRepositoryRoot(sub)).toBe(base);
  });

  it("stops at the nearest repository when repositories are nested", () => {
    mkdirSync(join(base, ".git"));
    const inner = join(base, "vendor", "lib");
    mkdirSync(join(inner, ".git"), { recursive: true });
    expect(gitRepositoryRoot(join(inner, "src"))).toBe(inner);
  });

  it("falls back to the working directory outside a repository", () => {
    expect(gitRepositoryRoot("/work/not/a/repo")).toBe("/work/not/a/repo");
  });

  it("does not climb above GITHUB_WORKSPACE to a repository someone else put there", () => {
    mkdirSync(join(base, ".git"));
    const workspace = join(base, "work");
    const sub = join(workspace, "pkg");
    mkdirSync(sub, { recursive: true });
    vi.stubEnv("GITHUB_WORKSPACE", workspace);
    try {
      expect(gitRepositoryRoot(sub)).toBe(sub);
      mkdirSync(join(workspace, ".git"));
      expect(gitRepositoryRoot(sub)).toBe(workspace);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("ignores a .git planted directly in a shared temporary directory", () => {
    const shared = mkdtempSync(join(tmpdir(), "gitroot-shared-"));
    try {
      // stand in for /tmp itself: the temporary directory is the one a stranger can write to
      vi.stubEnv("TMPDIR", shared);
      mkdirSync(join(shared, ".git"));
      const cwd = join(shared, "job");
      mkdirSync(cwd);
      expect(gitRepositoryRoot(cwd)).toBe(cwd);
    } finally {
      vi.unstubAllEnvs();
      rmSync(shared, { recursive: true, force: true });
    }
  });

  it.skipIf(process.platform === "win32")(
    "returns the real path, which is what git compares, for a working directory behind a symlink",
    () => {
      const real = join(base, "real");
      mkdirSync(join(real, ".git"), { recursive: true });
      mkdirSync(join(real, "sub"));
      const link = join(base, "link");
      symlinkSync(real, link);
      expect(gitRepositoryRoot(join(link, "sub"))).toBe(real);
    },
  );

  it.skipIf(process.platform === "win32")(
    "finds the repository the working directory really is in, not the one its symlink name sits in",
    () => {
      mkdirSync(join(base, "outer", ".git"), { recursive: true });
      const inner = join(base, "elsewhere", "repo");
      mkdirSync(join(inner, ".git"), { recursive: true });
      symlinkSync(inner, join(base, "outer", "alias"));
      expect(gitRepositoryRoot(join(base, "outer", "alias"))).toBe(inner);
    },
  );
});
