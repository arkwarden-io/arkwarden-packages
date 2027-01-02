import { EventEmitter } from "node:events";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SandboxHost } from "./host.ts";

const cp = vi.hoisted(() => ({
  spawn: vi.fn(),
  spawnSync: vi.fn(),
}));

const tracking = vi.hoisted(() => ({ trackChild: vi.fn(), untrackChild: vi.fn() }));

/** programs this test pretends are not installed in a root-owned directory. */
const untrusted = vi.hoisted(() => new Set<string>());

// a fake child has no real process group: nothing here may be left tracked for the exit handler
// to signal
vi.mock("./subprocess.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./subprocess.ts")>();
  return { ...actual, trackChild: tracking.trackChild, untrackChild: tracking.untrackChild };
});

vi.mock("node:child_process", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:child_process")>();
  return { ...actual, spawn: cp.spawn, spawnSync: cp.spawnSync };
});

// the sandbox's programs are looked up in root-owned directories on the real file system;
// these tests are about the command line they build, so every program is "found" in
// /usr/bin, whatever this machine has installed (trustedBinary.test.ts covers the lookup).
vi.mock("./trustedBinary.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./trustedBinary.ts")>();
  return {
    ...actual,
    trustedBinary: (name: string) => (untrusted.has(name) ? undefined : `/usr/bin/${name}`),
  };
});

/** minimal ChildProcess stand-in. emits nothing until the test says so. */
class FakeProc extends EventEmitter {
  stdout = new EventEmitter();
  stderr = new EventEmitter();
  pid: number | undefined = 12345;
  unref = vi.fn();
  kill = vi.fn(() => {
    this.emit("exit", null);
    return true;
  });
}

type ShellModule = typeof import("./runner.ts") & typeof import("./shellEnv.ts");

/** the host's own credential variables, as a model provider's federation would have them */
const HOST_CREDENTIALS = {
  names: [
    "TEST_HOST_FEDERATION_RULE_ID",
    "TEST_HOST_ORGANIZATION_ID",
    "TEST_HOST_IDENTITY_TOKEN_FILE",
    "TEST_HOST_SERVICE_ACCOUNT_ID",
    "TEST_HOST_WORKSPACE_ID",
  ],
  pointers: ["TEST_HOST_IDENTITY_TOKEN_FILE"],
};

/** the host's own files in its temp dir: every `host-*` file but the one the agent edits. */
function hostAssets(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter(
        (entry) =>
          entry.isFile() && entry.name.startsWith("host-") && entry.name !== "host-learnings.md",
      )
      .map((entry) => join(dir, entry.name));
  } catch {
    return [];
  }
}

/** the host's private directories in its temp dir (a script there holds a live token). */
function hostPrivateDirs(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && entry.name.startsWith("host-askpass-"))
      .map((entry) => join(dir, entry.name));
  } catch {
    return [];
  }
}

/** what `loadShell` installs as the host; a test may add to it before loading. */
let hostOverrides: Partial<SandboxHost> = {};
/** install a host that names nothing but its credential cover */
let bareHost = false;

/** fresh module instance so module-level caches (sandbox method, repo root)
 * don't leak between tests. The network policy is `open` here: these tests cover
 * the PID/mount sandbox's own command line, and the allow-list wrapping has its
 * own file (runner.network.test.ts). */
async function loadShell(): Promise<ShellModule> {
  vi.resetModules();
  const { setSandboxHost } = await import("./host.ts");
  setSandboxHost({
    label: "test-host",
    tempDir: () => process.env.TEST_HOST_TEMP_DIR || undefined,
    requireTempDir: () => {
      const dir = process.env.TEST_HOST_TEMP_DIR;
      if (!dir) throw new Error("TEST_HOST_TEMP_DIR not set");
      return dir;
    },
    ...(bareHost
      ? {}
      : {
          dataDirs: ["/var/lib/test-host"],
          sealedPaths: hostAssets,
          hiddenPaths: hostPrivateDirs,
        }),
    credentialEnv: HOST_CREDENTIALS,
    ...hostOverrides,
  });
  const network = await import("./network.ts");
  network.configureShellNetwork({ mode: "open", hosts: [] });
  return { ...(await import("./runner.ts")), ...(await import("./shellEnv.ts")) };
}

/**
 * One foreground command as a host's shell tool runs it: the environment for its mode (the
 * restricted allow-list, or `inherit` for "enabled") without the host's credentials, the
 * working directory checked, the timeout clamped. A refusal rejects.
 */
async function runCommand(
  shell: ShellModule,
  params: {
    command: string;
    working_directory?: string;
    timeout?: number;
    mode?: "restricted" | "enabled";
  },
): Promise<import("./runner.ts").SandboxedRun> {
  const env = shell.shellEnv(params.mode === "enabled" ? "inherit" : "restricted");
  return shell.runSandboxed({
    command: params.command,
    env,
    cwd: shell.resolveShellWorkingDirectory(params.working_directory),
    timeout: shell.resolveShellTimeout(params.timeout),
  });
}

/** One background command as a host's shell tool starts it. */
function startCommand(shell: ShellModule, command: string) {
  return shell.startBackground({
    command,
    env: shell.shellEnv("restricted"),
    cwd: shell.resolveShellWorkingDirectory(undefined),
  });
}

let tempDir: string;

beforeEach(() => {
  vi.resetAllMocks();
  untrusted.clear();
  hostOverrides = {};
  bareHost = false;
  tempDir = mkdtempSync(join(tmpdir(), "sbx-shell-test-"));
  vi.stubEnv("TEST_HOST_TEMP_DIR", tempDir);
  // default: no CI, no GHA workspace — sandbox detection returns "none" and
  // the repo-root probe is exercised explicitly where needed. A CI job running
  // these tests sets GITHUB_ACTIONS, which would turn the sandbox on.
  vi.stubEnv("CI", "false");
  vi.stubEnv("GITHUB_ACTIONS", "");
  // no other CI service's marker, which would make the sandbox say it is off
  for (const name of [
    "JENKINS_URL",
    "CODEBUILD_BUILD_ID",
    "TEAMCITY_VERSION",
    "BITBUCKET_BUILD_NUMBER",
    "bamboo_buildKey",
    "GO_PIPELINE_NAME",
  ]) {
    vi.stubEnv(name, "");
  }
  vi.stubEnv("GITHUB_WORKSPACE", "/work/repo");
  // a runner home that does not exist, so no script here carries the read-only home seal
  // (the tests that cover it name a real one)
  vi.stubEnv("HOME", join(tempDir, "no-runner-home"));
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("getSandboxMethod", () => {
  it("is 'none' outside CI and caches the result", async () => {
    const shell = await loadShell();
    expect(shell.getSandboxMethod()).toBe("none");
    expect(shell.getSandboxMethod()).toBe("none");
    expect(cp.spawnSync).not.toHaveBeenCalled();
  });

  it("says so at warning level when a CI service it does not recognise is running it unsandboxed", async () => {
    vi.stubEnv("JENKINS_URL", "https://ci.example.org/");
    const shell = await loadShell();
    const warnings: string[] = [];
    const { setLogger } = await import("@arkwarden/core/logger");
    setLogger({
      info: () => {},
      warning: (message: string) => warnings.push(message),
      error: () => {},
      success: () => {},
      debug: () => {},
    });
    try {
      expect(shell.getSandboxMethod()).toBe("none");
      expect(warnings).toEqual([expect.stringMatching(/JENKINS_URL is set.*unsandboxed/)]);
      expect(cp.spawnSync).not.toHaveBeenCalled();
    } finally {
      setLogger(undefined);
    }
  });

  it("stays quiet outside CI when no CI marker is set", async () => {
    const shell = await loadShell();
    const warnings: string[] = [];
    const { setLogger } = await import("@arkwarden/core/logger");
    setLogger({
      info: () => {},
      warning: (message: string) => warnings.push(message),
      error: () => {},
      success: () => {},
      debug: () => {},
    });
    try {
      expect(shell.getSandboxMethod()).toBe("none");
      expect(warnings).toEqual([]);
    } finally {
      setLogger(undefined);
    }
  });

  it("prefers sudo unshare, whose privilege drop keeps the seals in place, when both probes pass", async () => {
    vi.stubEnv("CI", "true");
    cp.spawnSync.mockReturnValue({ status: 0 });
    const shell = await loadShell();
    expect(shell.getSandboxMethod()).toBe("sudo-unshare");
    // cached, and the unprivileged method was never probed
    shell.getSandboxMethod();
    expect(cp.spawnSync).toHaveBeenCalledTimes(1);
    expect(cp.spawnSync.mock.calls[0]?.[0]).toBe("/usr/bin/sudo");
  });

  it("uses unprivileged unshare only when sudo unshare is not available, and warns that its seals can be undone", async () => {
    vi.stubEnv("CI", "true");
    const warnings: string[] = [];
    cp.spawnSync.mockReturnValueOnce({ status: 1 }).mockReturnValue({ status: 0 });
    const shell = await loadShell();
    // after loadShell, which resets the modules: this is the logger the runner uses
    const { setLogger } = await import("@arkwarden/core/logger");
    setLogger({
      info: () => {},
      warning: (message: string) => warnings.push(message),
      error: () => {},
      success: () => {},
      debug: () => {},
    });
    try {
      expect(shell.getSandboxMethod()).toBe("unshare");
      // by absolute path, and with no PATH to be led astray by
      expect(cp.spawnSync).toHaveBeenCalledWith(
        "/usr/bin/unshare",
        ["--pid", "--fork", "--mount-proc", "true"],
        { timeout: 5000, stdio: "ignore", env: { PATH: "/usr/sbin:/usr/bin:/sbin:/bin" } },
      );
      expect(warnings).toEqual([expect.stringMatching(/unprivileged unshare.*CAP_SYS_ADMIN/)]);
      // cached — no second probe
      shell.getSandboxMethod();
      expect(cp.spawnSync).toHaveBeenCalledTimes(2);
    } finally {
      setLogger(undefined);
    }
  });

  it("keeps the sandbox on a GitHub runner whose CI variable was turned off", async () => {
    vi.stubEnv("CI", "false");
    vi.stubEnv("GITHUB_ACTIONS", "true");
    cp.spawnSync.mockReturnValueOnce({ status: 1 }).mockReturnValue({ status: 0 });
    const shell = await loadShell();
    expect(shell.getSandboxMethod()).toBe("unshare");
    cp.spawnSync.mockReturnValue({ status: 1 });
    const refused = await loadShell();
    expect(refused.getSandboxMethod()).toBe("none");
    // no sandbox on a runner is a refusal, never a quiet fall back to plain bash
    expect(refused.sandboxMode()).toBe("unavailable");
  });

  it("keeps the sandbox on a runner whose CI variable is missing", async () => {
    vi.stubEnv("CI", "");
    vi.stubEnv("GITHUB_ACTIONS", "true");
    cp.spawnSync.mockReturnValue({ status: 1 });
    const shell = await loadShell();
    expect(shell.sandboxMode()).toBe("unavailable");
  });

  it("probes sudo unshare with the setpriv drop it will use", async () => {
    vi.stubEnv("CI", "true");
    cp.spawnSync.mockReturnValueOnce({ status: 0 });
    const shell = await loadShell();
    expect(shell.getSandboxMethod()).toBe("sudo-unshare");
    expect(cp.spawnSync).toHaveBeenLastCalledWith(
      "/usr/bin/sudo",
      expect.arrayContaining([
        "/usr/bin/unshare",
        "--pid",
        "--fork",
        "--mount-proc",
        "/usr/bin/setpriv",
        "true",
      ]),
      { timeout: 5000, stdio: "ignore", env: {} },
    );
  });

  it("has no sandbox as root even where every probe would pass: root has no privilege drop to keep the seals", async () => {
    vi.stubEnv("CI", "true");
    vi.doMock("node:os", async (importOriginal) => {
      const actual = await importOriginal<typeof import("node:os")>();
      return { ...actual, userInfo: () => ({ ...actual.userInfo(), uid: 0, gid: 0 }) };
    });
    // `sudo unshare ... setpriv --reuid=0` would pass its probe and drop nothing
    cp.spawnSync.mockReturnValueOnce({ status: 1 }).mockReturnValue({ status: 0 });
    const shell = await loadShell();
    expect(shell.getSandboxMethod()).toBe("none");
    expect(shell.sandboxMode()).toBe("unavailable");
    expect(cp.spawnSync).not.toHaveBeenCalled();
    vi.doUnmock("node:os");
  });

  it("will not build a privilege drop to root", async () => {
    const shell = await loadShell();
    expect(() => shell.dropPrivilegesArgs(0, 0)).toThrow(/as root/);
    expect(shell.dropPrivilegesArgs(1000, 1000)).toContain("--reuid=1000");
  });

  it("has no sandbox as root where sudo is missing, so CI refuses rather than runs unsealed", async () => {
    vi.stubEnv("CI", "true");
    vi.doMock("node:os", async (importOriginal) => {
      const actual = await importOriginal<typeof import("node:os")>();
      return { ...actual, userInfo: () => ({ ...actual.userInfo(), uid: 0, gid: 0 }) };
    });
    cp.spawnSync.mockImplementation((cmd: string) => ({ status: cmd.endsWith("/sudo") ? 1 : 0 }));
    const shell = await loadShell();
    expect(shell.getSandboxMethod()).toBe("none");
    expect(shell.sandboxMode()).toBe("unavailable");
    vi.doUnmock("node:os");
  });

  it("is 'none' when both probes fail (including thrown probes)", async () => {
    vi.stubEnv("CI", "true");
    cp.spawnSync.mockImplementation(() => {
      throw new Error("spawnSync ENOENT");
    });
    const shell = await loadShell();
    expect(shell.getSandboxMethod()).toBe("none");
  });
});

describe("a host that requires the sandbox", () => {
  /** a CI service the sandbox does not recognise: nothing it looks at is set, a Jenkins marker is */
  function unrecognisedCi() {
    vi.stubEnv("CI", "");
    vi.stubEnv("GITHUB_ACTIONS", "");
    vi.stubEnv("JENKINS_URL", "https://ci.example.org/");
  }

  it("refuses to run a command unsandboxed on a CI it does not recognise, with an error that says why", async () => {
    unrecognisedCi();
    hostOverrides = { requireSandbox: true };
    // no namespace to be had here
    cp.spawnSync.mockReturnValue({ status: 1 });
    const shell = await loadShell();
    expect(shell.sandboxMode()).toBe("unavailable");
    const refusal = /requireSandbox.*refus.*not run.*unsandboxed|sandbox is required/s;
    await expect(runCommand(shell, { command: "ls" })).rejects.toThrow(refusal);
    await expect(runCommand(shell, { command: "ls" })).rejects.toThrow(/unshare/);
    await expect(startCommand(shell, "npm run dev")).rejects.toThrow(refusal);
    // never a plain `bash -c` instead
    expect(cp.spawn).not.toHaveBeenCalled();
  });

  it("turns the sandbox on for a CI it does not recognise, where it is available", async () => {
    unrecognisedCi();
    hostOverrides = { requireSandbox: true };
    cp.spawnSync.mockReturnValueOnce({ status: 0 });
    const shell = await loadShell();
    expect(shell.getSandboxMethod()).toBe("sudo-unshare");
    expect(shell.sandboxMode()).toBe("sandboxed");
    const proc = new FakeProc();
    cp.spawn.mockReturnValue(proc);
    const resultP = runCommand(shell, { command: "make build" });
    proc.emit("exit", 0);
    await resultP;
    expect(cp.spawn.mock.calls[0]?.[0]).toBe("/usr/bin/sudo");
  });

  it("refuses outside any CI too, since it is the host that asked for it", async () => {
    vi.stubEnv("CI", "false");
    hostOverrides = { requireSandbox: true };
    cp.spawnSync.mockReturnValue({ status: 1 });
    const shell = await loadShell();
    await expect(runCommand(shell, { command: "ls" })).rejects.toThrow(/sandbox is required/);
    expect(cp.spawn).not.toHaveBeenCalled();
  });

  it("refuses where the runner is root, which has no sandbox", async () => {
    unrecognisedCi();
    hostOverrides = { requireSandbox: true };
    vi.doMock("node:os", async (importOriginal) => {
      const actual = await importOriginal<typeof import("node:os")>();
      return { ...actual, userInfo: () => ({ ...actual.userInfo(), uid: 0, gid: 0 }) };
    });
    try {
      cp.spawnSync.mockReturnValue({ status: 0 });
      const shell = await loadShell();
      await expect(runCommand(shell, { command: "ls" })).rejects.toThrow(/sandbox is required/);
      expect(cp.spawn).not.toHaveBeenCalled();
    } finally {
      vi.doUnmock("node:os");
    }
  });

  it("refuses the blocking offline run as well", async () => {
    unrecognisedCi();
    hostOverrides = { requireSandbox: true };
    cp.spawnSync.mockReturnValue({ status: 1 });
    const shell = await loadShell();
    expect(() =>
      shell.runSandboxedOfflineSync({
        command: "ls",
        env: {},
        cwd: "/work/repo",
        timeout: 1000,
        maxBuffer: 1024,
      }),
    ).toThrow(/no sandbox on this runner/);
  });

  it("is off unless asked for: the same CI runs plain bash with a warning, as before", async () => {
    unrecognisedCi();
    cp.spawnSync.mockReturnValue({ status: 1 });
    const shell = await loadShell();
    const proc = new FakeProc();
    cp.spawn.mockReturnValue(proc);
    const resultP = runCommand(shell, { command: "ls" });
    proc.emit("exit", 0);
    await resultP;
    expect(cp.spawn.mock.calls[0]?.[0]).toBe("bash");
    expect(shell.sandboxMode()).toBe("unsandboxed");

    // and a host that says no is the same as one that says nothing
    hostOverrides = { requireSandbox: false };
    const explicit = await loadShell();
    expect(explicit.sandboxMode()).toBe("unsandboxed");
  });

  it("names requireSandbox in the warning of an unrecognised CI that is running unsandboxed", async () => {
    unrecognisedCi();
    const shell = await loadShell();
    const warnings: string[] = [];
    const { setLogger } = await import("@arkwarden/core/logger");
    setLogger({
      info: () => {},
      warning: (message: string) => warnings.push(message),
      error: () => {},
      success: () => {},
      debug: () => {},
    });
    try {
      shell.getSandboxMethod();
      expect(warnings.join("\n")).toContain("requireSandbox");
    } finally {
      setLogger(undefined);
    }
  });

  it("is refused by the host when it is not a boolean, so a string that says false cannot switch it on or off by accident", async () => {
    const { setSandboxHost, resetSandboxHost } = await import("./host.ts");
    resetSandboxHost();
    for (const value of ["false", "1", 1, null]) {
      expect(() =>
        setSandboxHost({
          label: "test-host",
          tempDir: () => undefined,
          credentialEnv: { names: [], pointers: [] },
          requireSandbox: value as unknown as boolean,
        }),
      ).toThrow(/requireSandbox must be true or false/);
    }
    resetSandboxHost();
  });
});

describe("isGitCommand", () => {
  it("detects git invocations in all the shapes it knows", async () => {
    const shell = await loadShell();
    for (const command of [
      "git status",
      "git",
      "sudo git push origin main",
      "ls; git checkout main",
      "true && git commit -m x",
      "false || sudo git rebase",
      // hardened shapes: newline-separated, subshell, and command substitution
      "echo hi\ngit push",
      "(git status)",
      "echo $(git rev-parse HEAD)",
      "echo `git log -1`",
      // further-hardened shapes: brace group, carriage return, launcher prefixes
      "{ git push; }",
      "echo hi\rgit push",
      "env git push",
      "command git commit -m x",
    ]) {
      expect(shell.isGitCommand(command), command).toBe(true);
    }
    expect(cp.spawn).not.toHaveBeenCalled();
  });

  it("does not reject benign commands that merely contain the substring 'git'", async () => {
    const shell = await loadShell();
    expect(shell.isGitCommand("echo digit && echo legit")).toBe(false);
    const proc = new FakeProc();
    cp.spawn.mockReturnValue(proc);
    const resultP = runCommand(shell, {
      command: "echo digit && echo legit",
    });
    proc.stdout.emit("data", Buffer.from("digit\nlegit\n"));
    proc.emit("exit", 0);
    const result = await resultP;
    expect(result.exitCode).toBe(0);
  });

  it("does not reject git as part of another word", async () => {
    const shell = await loadShell();
    expect(shell.isGitCommand("cat .gitignore")).toBe(false);
    const proc = new FakeProc();
    cp.spawn.mockReturnValue(proc);
    const resultP = runCommand(shell, {
      command: "cat .gitignore",
    });
    proc.stdout.emit("data", Buffer.from("node_modules\n"));
    proc.emit("exit", 0);
    const result = await resultP;
    expect(result.exitCode).toBe(0);
    expect(result.output).toContain("node_modules");
  });
});

describe("foreground execution (no sandbox)", () => {
  it("gives the command none of the host's federation variables, in either mode, even allow-listed", async () => {
    const names = HOST_CREDENTIALS.names;
    for (const name of names) vi.stubEnv(name, "canary-federation-value");
    vi.stubEnv("TF_IN_AUTOMATION", "1");
    try {
      for (const mode of ["restricted", "enabled"] as const) {
        cp.spawn.mockReset();
        const shell = await loadShell();
        // the allow-list module instance the freshly loaded runner reads
        const { setEnvAllowlist } = await import("@arkwarden/core/secrets");
        setEnvAllowlist([...names, "TF_IN_AUTOMATION"].join("\n"));
        const proc = new FakeProc();
        cp.spawn.mockReturnValue(proc);
        const resultP = runCommand(shell, { command: "env", mode });
        proc.emit("exit", 0);
        await resultP;
        const [, , opts] = cp.spawn.mock.calls[0] as [
          string,
          string[],
          { env: Record<string, string> },
        ];
        const { env } = opts;
        for (const name of names) expect(env, `${mode} ${name}`).not.toHaveProperty(name);
        expect(JSON.stringify(env)).not.toContain("canary-federation-value");
        expect(env.TF_IN_AUTOMATION, mode).toBe("1");
      }
    } finally {
      (await import("@arkwarden/core/secrets")).setEnvAllowlist("");
    }
  });

  it("runs bash -c and returns the output with the exit code", async () => {
    const shell = await loadShell();
    const proc = new FakeProc();
    cp.spawn.mockReturnValue(proc);
    const resultP = runCommand(shell, {
      command: "echo hi",
    });
    proc.stdout.emit("data", Buffer.from("hi\n"));
    proc.emit("exit", 0);
    const result = await resultP;
    expect(result.output).toContain("hi");
    expect(result.exitCode).toBe(0);
    expect(cp.spawn).toHaveBeenCalledTimes(1);
    const call = cp.spawn.mock.calls[0] ?? [];
    expect(call[0]).toBe("bash");
    expect(call[1]).toEqual(["-c", "echo hi"]);
    expect(call[2]).toMatchObject({ detached: true });
  });

  it("combines stdout and stderr and surfaces non-zero exit codes", async () => {
    const shell = await loadShell();
    const proc = new FakeProc();
    cp.spawn.mockReturnValue(proc);
    const resultP = runCommand(shell, {
      command: "boom",
    });
    proc.stdout.emit("data", Buffer.from("partial output\n"));
    proc.stderr.emit("data", Buffer.from("error: kaboom\n"));
    proc.emit("exit", 3);
    const result = await resultP;
    const text = result.output;
    expect(text).toContain("partial output");
    expect(text).toContain("error: kaboom");
    expect(result.exitCode).toBe(3);
  });

  it("reports exit code -1 when the process errors before exiting", async () => {
    const shell = await loadShell();
    const proc = new FakeProc();
    cp.spawn.mockReturnValue(proc);
    // a spawn that failed never got a pid — that is what makes the error final.
    proc.pid = undefined;
    const resultP = runCommand(shell, {
      command: "nope",
    });
    proc.emit("error", new Error("spawn failed"));
    const result = await resultP;
    expect(result.exitCode).toBe(-1);
  });

  it("reports a signal-killed process as 128+signo, not as a spawn failure", async () => {
    const shell = await loadShell();
    const proc = new FakeProc();
    cp.spawn.mockReturnValue(proc);
    const resultP = shell.runSandboxed({ command: "x", env: {}, cwd: "/", timeout: 60_000 });
    proc.emit("exit", null, "SIGKILL");
    const result = await resultP;
    expect(result.exitCode).toBe(137);
    expect(result.output).toContain("[killed by SIGKILL]");
    expect(result.spawnError).toBeUndefined();
  });

  it("carries the spawn error message out of a process that never started", async () => {
    const shell = await loadShell();
    const proc = new FakeProc();
    proc.pid = undefined;
    cp.spawn.mockReturnValue(proc);
    const resultP = shell.runSandboxed({ command: "x", env: {}, cwd: "/", timeout: 60_000 });
    proc.emit("error", new Error("spawn bash ENOENT"));
    expect(await resultP).toMatchObject({ exitCode: -1, spawnError: "spawn bash ENOENT" });
  });

  it("does not resolve on an 'error' from a failed kill — the child is still running", async () => {
    // under sudo-unshare the group is root-owned, so a kill attempt EPERMs and
    // Node reports it as 'error' on a process that has a pid and keeps going.
    const shell = await loadShell();
    const proc = new FakeProc();
    cp.spawn.mockReturnValue(proc);
    let settled = false;
    const resultP = shell
      .runSandboxed({ command: "x", env: {}, cwd: "/", timeout: 60_000 })
      .finally(() => {
        settled = true;
      });
    proc.emit("error", Object.assign(new Error("kill EPERM"), { code: "EPERM" }));
    await new Promise((r) => setTimeout(r, 10));
    expect(settled).toBe(false);
    proc.stdout.emit("data", Buffer.from("still here\n"));
    proc.emit("exit", 0, null);
    expect(await resultP).toMatchObject({ exitCode: 0, output: "still here\n" });
  });

  it("keeps the output that is read after the process has ended", async () => {
    const shell = await loadShell();
    const proc = new FakeProc();
    cp.spawn.mockReturnValue(proc);
    const resultP = shell.runSandboxed({ command: "x", env: {}, cwd: "/", timeout: 60_000 });
    proc.emit("exit", 1, null);
    await new Promise((r) => setTimeout(r, 1));
    proc.stdout.emit("data", Buffer.from("the report"));
    proc.stderr.emit("data", Buffer.from("a warning"));
    proc.emit("close", 1, null);
    expect(await resultP).toMatchObject({
      exitCode: 1,
      stdout: "the report",
      stderr: "a warning",
    });
  });

  it("keeps the whole output of a command that ends while the host handles another one", async () => {
    const real = await vi.importActual<typeof import("node:child_process")>("node:child_process");
    const shell = await loadShell();
    const block = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
    const start = (script: string, onStdout?: () => void) => {
      cp.spawn.mockImplementationOnce(() =>
        real.spawn("/bin/sh", ["-c", script], { stdio: ["ignore", "pipe", "pipe"] }),
      );
      return shell.runSandboxed({
        command: "x",
        env: {},
        cwd: "/",
        timeout: 60_000,
        ...(onStdout ? { onStdout } : {}),
      });
    };
    // The first command has written and ended before the host reads anything. While the host works
    // on that output the second one writes and ends, so the host collects both exits at once, with
    // the second one's output still unread.
    const first = start("echo first", () => block(1500));
    const second = start("sleep 1; head -c 50000 /dev/zero | tr '\\0' x; exit 1");
    await new Promise((r) => setTimeout(r, 1));
    block(400);
    expect((await first).stdout).toBe("first\n");
    const { exitCode, stdout } = await second;
    expect({ exitCode, length: stdout?.length }).toEqual({ exitCode: 1, length: 50_000 });
  });

  it("returns when a background process keeps the streams open, and when it goes on writing", async () => {
    const shell = await loadShell();
    for (const writes of [false, true]) {
      const proc = new FakeProc();
      cp.spawn.mockReturnValue(proc);
      const resultP = shell.runSandboxed({ command: "x", env: {}, cwd: "/", timeout: 60_000 });
      proc.stdout.emit("data", Buffer.from("done\n"));
      proc.emit("exit", 0, null);
      const noise = writes
        ? setInterval(() => proc.stdout.emit("data", Buffer.from(".")), 20)
        : undefined;
      const result = await resultP;
      clearInterval(noise);
      expect(result.exitCode).toBe(0);
      expect(result.stdout).toMatch(writes ? /^done\n\.+$/ : /^done\n$/);
    }
  });

  it("streams stdout and stderr chunks to the callbacks as well as the buffer", async () => {
    const shell = await loadShell();
    const proc = new FakeProc();
    cp.spawn.mockReturnValue(proc);
    const onStdout = vi.fn();
    const onStderr = vi.fn();
    const resultP = shell.runSandboxed({
      command: "x",
      env: {},
      cwd: "/",
      timeout: 60_000,
      onStdout,
      onStderr,
    });
    proc.stdout.emit("data", Buffer.from("out"));
    proc.stderr.emit("data", Buffer.from("err"));
    proc.emit("exit", 0, null);
    expect((await resultP).output).toBe("out\nerr");
    expect(onStdout).toHaveBeenCalledWith("out");
    expect(onStderr).toHaveBeenCalledWith("err");
  });

  it("kills the process group and reports a timeout", async () => {
    const killSpy = vi.spyOn(process, "kill").mockImplementation(() => {
      throw new Error("ESRCH");
    });
    try {
      const shell = await loadShell();
      const proc = new FakeProc();
      cp.spawn.mockReturnValue(proc);
      const result = await runCommand(shell, {
        command: "sleep 999",
        timeout: 1000,
      });
      const text = result.output;
      expect(result.timedOut).toBe(true);
      expect(result.exitCode).toBe(124);
      expect(text).toContain("[timed out after 1000ms]");
      expect(killSpy).toHaveBeenCalledWith(-12345, "SIGTERM");
      expect(proc.kill).toHaveBeenCalledWith("SIGKILL");
    } finally {
      killSpy.mockRestore();
    }
  });

  it("escalates SIGTERM to SIGKILL when the group survives the grace period", async () => {
    const proc = new FakeProc();
    const killSpy = vi.spyOn(process, "kill").mockImplementation(((
      _pid: number,
      signal?: string | number,
    ) => {
      if (signal === "SIGKILL") proc.emit("exit", null);
      return true;
    }) as typeof process.kill);
    try {
      const shell = await loadShell();
      cp.spawn.mockReturnValue(proc);
      const result = await runCommand(shell, {
        command: "sleep 999",
        timeout: 20,
      });
      expect(result.timedOut).toBe(true);
      expect(killSpy).toHaveBeenCalledWith(-12345, "SIGTERM");
      expect(killSpy).toHaveBeenCalledWith(-12345, "SIGKILL");
    } finally {
      killSpy.mockRestore();
    }
  });

  it("filters secrets from the child env in restricted mode", async () => {
    vi.stubEnv("SOME_PROVIDER_TOKEN", "sekrit");
    const shell = await loadShell();
    const proc = new FakeProc();
    cp.spawn.mockReturnValue(proc);
    const resultP = runCommand(shell, {
      command: "env",
      mode: "restricted",
    });
    proc.emit("exit", 0);
    await resultP;
    const opts = (cp.spawn.mock.calls[0] ?? [])[2] as {
      env: Record<string, string>;
    };
    expect(opts.env.SOME_PROVIDER_TOKEN).toBeUndefined();
  });

  // enabled mode widens the *command* surface, not credential access: vars the
  // restricted allowlist can't enumerate pass through, but secrets never do — so
  // no shell mode lets the agent read a credential out of `env`.
  it("widens the env in enabled mode but still denies secrets", async () => {
    vi.stubEnv("SOME_PROVIDER_TOKEN", "sekrit");
    vi.stubEnv("INPUT_MODULE_FETCH_TOKEN", "ghp_sekrit");
    vi.stubEnv("SOME_TOOLCHAIN_VAR", "visible");
    const shell = await loadShell();
    const proc = new FakeProc();
    cp.spawn.mockReturnValue(proc);
    const resultP = runCommand(shell, {
      command: "env",
      mode: "enabled",
    });
    proc.emit("exit", 0);
    await resultP;
    const opts = (cp.spawn.mock.calls[0] ?? [])[2] as {
      env: Record<string, string>;
    };
    // non-secret var the restricted allowlist would have dropped still gets through
    expect(opts.env.SOME_TOOLCHAIN_VAR).toBe("visible");
    // credentials stay out of the agent's reach
    expect(opts.env.SOME_PROVIDER_TOKEN).toBeUndefined();
    expect(opts.env.INPUT_MODULE_FETCH_TOKEN).toBeUndefined();
  });

  it("spills output beyond MAX_OUTPUT_CHARS to a tempfile, returning the tail (capOutput)", async () => {
    const shell = await loadShell();
    const proc = new FakeProc();
    cp.spawn.mockReturnValue(proc);
    const body = `HEAD-MARKER${"x".repeat(6000)}TAIL-MARKER`;
    const resultP = runCommand(shell, {
      command: "biglog",
    });
    proc.stdout.emit("data", Buffer.from(body));
    proc.emit("exit", 0);
    const result = await resultP;
    const text = shell.capOutput(result.output.trim());
    expect(text).toContain("chars truncated; output saved to");
    expect(text).toContain("TAIL-MARKER");
    expect(text).not.toContain("HEAD-MARKER");
    const match = text.match(/saved to (\S*shell-[0-9a-f]{8}\.log)/);
    expect(match).not.toBeNull();
    expect(readFileSync(match?.[1] ?? "", "utf-8")).toBe(body);
  });
});

describe("resolveShellWorkingDirectory", () => {
  let workspace: string;
  beforeEach(() => {
    workspace = realpathSync(mkdtempSync(join(tmpdir(), "sbx-wd-")));
    mkdirSync(join(workspace, "packages", "api"), { recursive: true });
    vi.stubEnv("GITHUB_WORKSPACE", workspace);
  });

  it("starts in the host's own directory when the agent named none", async () => {
    const shell = await loadShell();
    expect(shell.resolveShellWorkingDirectory(undefined)).toBe(process.cwd());
  });

  it("accepts the checkout, a directory in it and the run's temp dir, as real paths", async () => {
    const shell = await loadShell();
    expect(shell.resolveShellWorkingDirectory(workspace)).toBe(workspace);
    expect(shell.resolveShellWorkingDirectory(join(workspace, "packages", "api"))).toBe(
      join(workspace, "packages", "api"),
    );
    expect(shell.resolveShellWorkingDirectory(tempDir)).toBe(realpathSync(tempDir));
  });

  it("refuses a directory outside both, the system's and the checkout's parent included", async () => {
    const shell = await loadShell();
    for (const outside of ["/etc", "/", "/usr", dirname(workspace), `${workspace}/..`]) {
      expect(() => shell.resolveShellWorkingDirectory(outside), outside).toThrow(
        /outside the repository/,
      );
    }
  });

  it("refuses a path that does not exist", async () => {
    const shell = await loadShell();
    expect(() => shell.resolveShellWorkingDirectory(join(workspace, "missing"))).toThrow(
      /does not exist/,
    );
  });

  it("refuses a link in the checkout that points out of it, and a sibling that shares its prefix", async () => {
    const shell = await loadShell();
    symlinkSync("/etc", join(workspace, "etc-link"));
    expect(() => shell.resolveShellWorkingDirectory(join(workspace, "etc-link"))).toThrow(
      /outside the repository/,
    );
    const sibling = `${workspace}-evil`;
    mkdirSync(sibling);
    expect(() => shell.resolveShellWorkingDirectory(sibling)).toThrow(/outside the repository/);
  });

  it("refuses a command's call without starting anything", async () => {
    const shell = await loadShell();
    await expect(
      runCommand(shell, {
        command: "ls",
        working_directory: "/etc",
      }),
    ).rejects.toThrow(/outside the repository/);
    expect(cp.spawn).not.toHaveBeenCalled();
  });
});

describe("resolveShellTimeout", () => {
  it("defaults when missing or not a finite number", async () => {
    const { resolveShellTimeout } = await import("./runner.ts");
    expect(resolveShellTimeout(undefined)).toBe(30_000);
    expect(resolveShellTimeout(Number.NaN)).toBe(30_000);
    expect(resolveShellTimeout(Number.POSITIVE_INFINITY)).toBe(30_000);
  });

  it("raises zero, negative and sub-second values to one second", async () => {
    const { resolveShellTimeout } = await import("./runner.ts");
    expect(resolveShellTimeout(0)).toBe(1_000);
    expect(resolveShellTimeout(-5)).toBe(1_000);
    expect(resolveShellTimeout(180)).toBe(1_000);
  });

  it("keeps in-range values and caps at two minutes", async () => {
    const { resolveShellTimeout } = await import("./runner.ts");
    expect(resolveShellTimeout(45_000)).toBe(45_000);
    expect(resolveShellTimeout(600_000)).toBe(120_000);
  });
});

describe("createCappedBuffer", () => {
  it("keeps everything and drops nothing while under the limit", async () => {
    const { createCappedBuffer } = await loadShell();
    const buf = createCappedBuffer(100);
    buf.push("hello ");
    buf.push("world");
    expect(buf.value()).toBe("hello world");
    expect(buf.droppedChars()).toBe(0);
  });

  it("bounds memory by keeping the TAIL once the limit is exceeded", async () => {
    const { createCappedBuffer } = await loadShell();
    const buf = createCappedBuffer(10);
    // push 50 chars in small chunks; only the last 10 survive
    for (let i = 0; i < 10; i++) buf.push("ABCDE");
    const value = buf.value();
    expect(value.length).toBe(10);
    expect(value).toBe("ABCDEABCDE");
    expect(buf.droppedChars()).toBe(40);
  });

  it("trims a single oversized chunk to the tail", async () => {
    const { createCappedBuffer } = await loadShell();
    const buf = createCappedBuffer(4);
    buf.push("0123456789");
    expect(buf.value()).toBe("6789");
    expect(buf.droppedChars()).toBe(6);
  });
});

describe("sandbox command construction", () => {
  it("wraps the command with proc/socket/fs mounts under unshare", async () => {
    vi.stubEnv("CI", "true");
    vi.stubEnv("GITHUB_WORKSPACE", "/work/it's repo");
    cp.spawnSync.mockReturnValueOnce({ status: 1 }).mockReturnValue({ status: 0 }); // unprivileged unshare available
    const shell = await loadShell();
    const proc = new FakeProc();
    cp.spawn.mockReturnValue(proc);
    const resultP = runCommand(shell, {
      command: "ls",
    });
    proc.emit("exit", 0);
    await resultP;

    const call = cp.spawn.mock.calls[0] ?? [];
    expect(call[0]).toBe("/usr/bin/unshare");
    const args = call[1] as string[];
    expect(args.slice(0, 5)).toEqual(["--pid", "--fork", "--mount-proc", "/usr/bin/bash", "-c"]);
    const script = args[5] ?? "";
    // the part that runs as root has a PATH of root-owned directories, and every mount
    // program is run by absolute path
    expect(script.startsWith("export PATH='/usr/sbin:/usr/bin:/sbin:/bin';")).toBe(true);
    expect(script).toContain("'/usr/bin/umount' -R /proc");
    expect(script).toContain("'/usr/bin/mount' --bind /dev/null /var/run/docker.sock");
    expect(script).toContain("mkdir -p '/var/lib/test-host'");
    expect(script).toContain("'/usr/bin/mount' -t tmpfs tmpfs '/var/lib/test-host'");
    expect(script).toContain('"$RUNNER_TEMP/_runner_file_commands"');
    // repo root comes from GITHUB_WORKSPACE, shell-escaped for the embedded quote
    expect(script).toContain("'/work/it'\\''s repo/.git'");
    // the command's own PATH comes back only after the root-phase setup, right before it
    expect(script.endsWith(`export PATH="\${SANDBOX_PATH:-$PATH}"; ls`)).toBe(true);
    const spawnOptions = call[2] as { env: Record<string, string> };
    expect(spawnOptions.env.PATH).toBe("/usr/sbin:/usr/bin:/sbin:/bin");
    expect(spawnOptions.env.SANDBOX_PATH).toBeDefined();
  });

  it("mounts the corepack shim dir read-only by its literal path, not a sandbox-side env var", async () => {
    vi.stubEnv("CI", "true");
    vi.stubEnv("TEST_HOST_TEMP_DIR", "/tmp/sbx-run");
    cp.spawnSync.mockReturnValueOnce({ status: 1 }).mockReturnValue({ status: 0 });
    const shell = await loadShell();
    const proc = new FakeProc();
    cp.spawn.mockReturnValue(proc);
    const resultP = runCommand(shell, { command: "ls" });
    proc.emit("exit", 0);
    await resultP;

    const args = (cp.spawn.mock.calls[0]?.[1] ?? []) as string[];
    const script = args[5] ?? "";
    const binDir = join("/tmp/sbx-run", "pm-bin");
    expect(script).toContain(`'/usr/bin/mount' -o remount,bind,ro '${binDir}'`);
    // restricted mode drops the host's temp-dir variable, so reading it inside would no-op
    expect(script).not.toContain("$TEST_HOST_TEMP_DIR");
  });

  it("seals the host's scripts read-only, with every ancestor bound so none can be renamed away", async () => {
    vi.stubEnv("CI", "true");
    const gate = join(tempDir, "host-gate.mjs");
    const stop = join(tempDir, "host-stop-hook.sh");
    const learnings = join(tempDir, "host-learnings.md");
    for (const file of [gate, stop, learnings]) writeFileSync(file, "x");
    cp.spawnSync.mockReturnValueOnce({ status: 1 }).mockReturnValue({ status: 0 });
    const shell = await loadShell();
    const proc = new FakeProc();
    cp.spawn.mockReturnValue(proc);
    const resultP = runCommand(shell, { command: "ls" });
    proc.emit("exit", 0);
    await resultP;

    const script = ((cp.spawn.mock.calls[0]?.[1] ?? []) as string[])[5] ?? "";
    for (const sealed of [gate, stop]) {
      expect(script).toContain(`'/usr/bin/mount' --bind '${sealed}' '${sealed}'`);
      expect(script).toContain(`'/usr/bin/mount' -o remount,bind,ro '${sealed}'`);
    }
    // the file the agent is meant to edit stays writable
    expect(script).not.toContain(`'${learnings}'`);
    // the directory holding them, and each directory above it, is a mount point of its own
    expect(script).toContain(`'/usr/bin/mount' --rbind '${tempDir}' '${tempDir}'`);
    expect(script.indexOf(`--rbind '${tempDir}'`)).toBeLessThan(script.indexOf(`--bind '${gate}'`));
    // and so is the checkout's, which holds `.git`
    expect(script).toContain("'/usr/bin/mount' --rbind '/work/repo' '/work/repo'");
  });

  /** run `ls` in the sandbox and return the generated unshare script. */
  async function sandboxScript(): Promise<string> {
    cp.spawnSync.mockReturnValueOnce({ status: 1 }).mockReturnValue({ status: 0 });
    const shell = await loadShell();
    const proc = new FakeProc();
    cp.spawn.mockReturnValue(proc);
    const resultP = runCommand(shell, { command: "ls" });
    proc.emit("exit", 0);
    await resultP;
    return ((cp.spawn.mock.calls[0]?.[1] ?? []) as string[])[5] ?? "";
  }

  it("hides a credential file a step left in the workspace, and the one the environment points at", async () => {
    vi.stubEnv("CI", "true");
    const creds = join(tempDir, "gha-creds-abc.json");
    const pointed = join(tempDir, "aws-credentials");
    for (const file of [creds, pointed]) writeFileSync(file, "x");
    vi.stubEnv("AWS_SHARED_CREDENTIALS_FILE", pointed);
    const script = await sandboxScript();

    for (const file of [creds, pointed]) {
      expect(script).toContain(`'/usr/bin/mount' --bind /dev/null '${file}'`);
    }
    // on top of the home's mounts, and before the command is reached
    expect(script.indexOf(`--bind /dev/null '${creds}'`)).toBeLessThan(script.indexOf(" ls"));
  });

  it("hides the token file the host names, as it hides the generic pointers", async () => {
    vi.stubEnv("CI", "true");
    const token = join(tempDir, "identity-token");
    writeFileSync(token, "x");
    vi.stubEnv("TEST_HOST_IDENTITY_TOKEN_FILE", token);
    const script = await sandboxScript();

    expect(script).toContain(`'/usr/bin/mount' --bind /dev/null '${token}'`);
    expect(script.indexOf(`--bind /dev/null '${token}'`)).toBeLessThan(script.indexOf(" ls"));
  });

  it("hides the generic credential files for a host that names no credential of its own", async () => {
    vi.stubEnv("CI", "true");
    const creds = join(tempDir, "gha-creds-abc.json");
    const npmrc = join(tempDir, "npmrc");
    const terraformrc = join(tempDir, "terraformrc");
    const token = join(tempDir, "identity-token");
    for (const file of [creds, npmrc, terraformrc, token]) writeFileSync(file, "x");
    vi.stubEnv("NPM_CONFIG_USERCONFIG", npmrc);
    vi.stubEnv("TF_CLI_CONFIG_FILE", terraformrc);
    vi.stubEnv("TEST_HOST_IDENTITY_TOKEN_FILE", token);
    hostOverrides = { credentialEnv: { names: [], pointers: [] } };
    const script = await sandboxScript();

    for (const file of [creds, npmrc, terraformrc]) {
      expect(script).toContain(`'/usr/bin/mount' --bind /dev/null '${file}'`);
    }
    // a pointer only this host's tools read is the host's to name
    expect(script).not.toContain(`'${token}'`);
  });

  it("hides the runner's own registration files, found from its variables, and the ones the host adds", async () => {
    vi.stubEnv("CI", "true");
    const install = mkdtempSync(join(tmpdir(), "sbx-runner-install-"));
    const runner = join(install, "actions-runner");
    const work = join(runner, "_work");
    mkdirSync(join(work, "_temp"), { recursive: true });
    const registration = [".runner", ".credentials", ".credentials_rsaparams"].map((name) =>
      join(runner, name),
    );
    for (const file of registration) writeFileSync(file, "x");
    const agent = join(install, "agent-secret");
    writeFileSync(agent, "x");
    vi.stubEnv("RUNNER_TEMP", join(work, "_temp"));
    // no host names any of them
    const found = await sandboxScript();
    for (const file of registration) {
      expect(found).toContain(`'/usr/bin/mount' --bind /dev/null '${file}'`);
    }
    expect(found).not.toContain(agent);
    cp.spawn.mockClear();

    hostOverrides = { runnerCredentialFiles: [agent] };
    const named = await sandboxScript();
    for (const file of [...registration, agent]) {
      expect(named).toContain(`'/usr/bin/mount' --bind /dev/null '${file}'`);
    }
    // before the command is reached
    expect(named.indexOf(`--bind /dev/null '${agent}'`)).toBeLessThan(named.indexOf(" ls"));
    rmSync(install, { recursive: true, force: true });
  });

  it("refuses to start the shell for a host credential file that is not an absolute path", async () => {
    vi.stubEnv("CI", "true");
    hostOverrides = { runnerCredentialFiles: ["agent/.secret"] };
    cp.spawnSync.mockReturnValueOnce({ status: 1 }).mockReturnValue({ status: 0 });
    const shell = await loadShell();
    await expect(runCommand(shell, { command: "ls" })).rejects.toThrow(/not an absolute path/);
    expect(cp.spawn).not.toHaveBeenCalled();
  });

  it("hides the credential files the host names under the runner's home, as it hides its own", async () => {
    vi.stubEnv("CI", "true");
    const home = mkdtempSync(join(tmpdir(), "sbx-runner-home-"));
    try {
      mkdirSync(join(home, ".tool.d"));
      mkdirSync(join(home, ".aws"));
      writeFileSync(join(home, ".toolrc"), "x");
      vi.stubEnv("HOME", home);
      const generic = await sandboxScript();
      expect(generic).toContain(`'/usr/bin/mount' -t tmpfs -o ro tmpfs '${join(home, ".aws")}'`);
      // Terraform's are built in, so a host that names none still gets them covered
      expect(generic).toContain(`tmpfs -o ro tmpfs '${join(home, ".terraform.d")}'`);
      expect(generic).toContain(`--bind /dev/null '${join(home, ".terraformrc")}'`);
      expect(generic).not.toContain(".tool");
      cp.spawn.mockClear();

      hostOverrides = {
        homeCredentialPaths: { dirs: [".tool.d"], files: [".toolrc"] },
      };
      const script = await sandboxScript();
      const dir = join(home, ".tool.d");
      const file = join(home, ".toolrc");
      expect(script).toContain(
        `[ ! -d '${dir}' ] || '/usr/bin/mount' -t tmpfs -o ro tmpfs '${dir}'`,
      );
      expect(script).toContain(`[ ! -f '${file}' ] || '/usr/bin/mount' --bind /dev/null '${file}'`);
      // after the home is read-only, and before the command is reached
      expect(script.indexOf(`tmpfs '${dir}'`)).toBeGreaterThan(
        script.indexOf(`-o remount,bind,ro '${home}'`),
      );
      expect(script.indexOf(`--bind /dev/null '${file}'`)).toBeLessThan(script.indexOf(" ls"));
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  it("seals the runner tool cache read-only, unless it holds the checkout", async () => {
    vi.stubEnv("CI", "true");
    const cache = mkdtempSync(join(tempDir, "..", "sbx-toolcache-"));
    vi.stubEnv("RUNNER_TOOL_CACHE", cache);
    try {
      const real = realpathSync(cache);
      expect(await sandboxScript()).toContain(`'/usr/bin/mount' -o remount,bind,ro '${real}'`);
      vi.resetAllMocks();
      vi.stubEnv("GITHUB_WORKSPACE", join(real, "repo"));
      expect(await sandboxScript()).not.toContain(`remount,bind,ro '${real}'`);
    } finally {
      rmSync(cache, { recursive: true, force: true });
    }
  });

  it("seals what the links in a PATH directory point at", async () => {
    vi.stubEnv("CI", "true");
    const root = realpathSync(mkdtempSync(join(tempDir, "..", "sbx-toollinks-")));
    try {
      for (const dir of ["bin", "install/bin"]) mkdirSync(join(root, dir), { recursive: true });
      writeFileSync(join(root, "install/bin/tool"), "x");
      symlinkSync(join(root, "install/bin/tool"), join(root, "bin/tool"));
      vi.stubEnv("PATH", `${join(root, "bin")}:${process.env.PATH}`);
      expect(await sandboxScript()).toContain(
        `'/usr/bin/mount' -o remount,bind,ro '${join(root, "install")}'`,
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("covers the ssh-agent sockets an earlier step left, the named one or no launch", async () => {
    vi.stubEnv("CI", "true");
    vi.stubEnv("SSH_AUTH_SOCK", "/run/agent/sock.1");
    vi.stubEnv("HOME", "/home/someone");
    const script = await sandboxScript();
    expect(script).toContain("a='/run/agent/sock.1'; if [ -S \"$a\" ]");
    expect(script).toContain("'/usr/bin/mount' --bind /dev/null \"$a\" 2>/dev/null || exit 125;");
    expect(script).toContain("'/tmp'/ssh-*/agent.*");
    expect(script).toContain("'/home/someone/.ssh/agent'/*");
    // and the whole script is still one bash can read
    const real = await vi.importActual<typeof import("node:child_process")>("node:child_process");
    expect(real.spawnSync("bash", ["-n", "-c", script]).status).toBe(0);
  });

  it("lets the host make what it seals before anything else is sealed, empty ones included", async () => {
    vi.stubEnv("CI", "true");
    const config = join(tempDir, ".host-config");
    const order: string[] = [];
    hostOverrides = {
      sealedPaths: (dir) => {
        order.push(`sealedPaths ${dir}`);
        mkdirSync(config, { recursive: true });
        return [config];
      },
    };
    const script = await sandboxScript();

    expect(order).toEqual([`sealedPaths ${tempDir}`]);
    // it existed when the script was built, though nothing had been written there
    expect(existsSync(config)).toBe(true);
    // bound onto itself and remounted read-only, which refuses a create in it
    expect(script).toContain(`'/usr/bin/mount' --bind '${config}' '${config}'`);
    expect(script).toContain(`'/usr/bin/mount' -o remount,bind,ro '${config}'`);
    // and nothing is remounted read-write afterwards
    expect(script).not.toContain("remount,bind,rw");
    // every ancestor is bound before the first path is made read-only
    expect(script.lastIndexOf("--rbind")).toBeLessThan(script.indexOf("-o remount,bind,ro"));
    // the temp dir itself stays writable
    expect(script).not.toContain(`remount,bind,ro '${tempDir}'`);
    expect(script).toContain(`--rbind '${tempDir}' '${tempDir}'`);
  });

  it("hides the host's private directories with an empty tmpfs, after the seals", async () => {
    vi.stubEnv("CI", "true");
    const askpass = mkdtempSync(join(tempDir, "host-askpass-"));
    const gate = join(tempDir, "host-gate.mjs");
    writeFileSync(gate, "x");
    const script = await sandboxScript();

    const hide = script.indexOf(
      `[ ! -d '${askpass}' ] || '/usr/bin/mount' -t tmpfs tmpfs '${askpass}'`,
    );
    expect(hide).toBeGreaterThan(-1);
    expect(script).toContain(`the sandbox could not hide ${askpass}, so the shell was not started`);
    expect(hide).toBeGreaterThan(script.indexOf(`-o remount,bind,ro '${gate}'`));
    expect(hide).toBeLessThan(script.indexOf(" ls"));
    // hidden, not sealed
    expect(script).not.toContain(`--bind '${askpass}'`);
  });

  it("has no host part when the host names nothing but its credential cover", async () => {
    vi.stubEnv("CI", "true");
    const gate = join(tempDir, "host-gate.mjs");
    writeFileSync(gate, "x");
    bareHost = true;
    const script = await sandboxScript();

    expect(script).not.toContain("/var/lib/test-host");
    expect(script).not.toContain(`'${gate}'`);
    expect(script).not.toContain("could not hide");
    // the runner's own seals are all still there
    expect(script).toContain("-o remount,bind,ro '/work/repo/.git'");
  });

  it("fails the launch, loudly, when a seal did not take", async () => {
    vi.stubEnv("CI", "true");
    const gate = join(tempDir, "host-gate.mjs");
    writeFileSync(gate, "x");
    const script = await sandboxScript();

    // each sealed path that exists is checked, as root, right after the seals: still writable
    // ends the launch with a message on stderr and status 125, before the command is reached
    expect(script).toContain(`[ ! -w '${gate}' ]`);
    expect(script).toContain(`the sandbox could not make ${gate} read-only`);
    expect(script).toContain("exit 125");
    expect(script.lastIndexOf("exit 125")).toBeLessThan(script.indexOf(" ls"));
  });

  it("goes back into the working directory through the new mounts, before the privilege drop", async () => {
    vi.stubEnv("CI", "true");
    cp.spawnSync.mockReturnValueOnce({ status: 0 });
    const shell = await loadShell();
    const proc = new FakeProc();
    cp.spawn.mockReturnValue(proc);
    const resultP = runCommand(shell, { command: "ls" });
    proc.emit("exit", 0);
    await resultP;

    const args = (cp.spawn.mock.calls[0]?.[1] ?? []) as string[];
    const script = args[args.length - 1] ?? "";
    const cwd = process.cwd();
    const reenter = script.indexOf(`cd -- '${cwd}'`);
    expect(reenter).toBeGreaterThan(-1);
    // after the last mount, before the drop (the chdir survives the exec)
    expect(reenter).toBeGreaterThan(script.lastIndexOf("--bind"));
    expect(reenter).toBeLessThan(script.indexOf("exec '/usr/bin/setpriv'"));
    // and it spawns in the same directory
    const spawnOptions = (cp.spawn.mock.calls[0] ?? [])[2] as { cwd: string };
    expect(spawnOptions.cwd).toBe(cwd);
  });

  it("re-enters the directory the agent chose, as its real path", async () => {
    vi.stubEnv("CI", "true");
    const workspace = mkdtempSync(join(tmpdir(), "sbx-workspace-"));
    mkdirSync(join(workspace, "sub"));
    vi.stubEnv("GITHUB_WORKSPACE", workspace);
    cp.spawnSync.mockReturnValueOnce({ status: 1 }).mockReturnValue({ status: 0 });
    const shell = await loadShell();
    const proc = new FakeProc();
    cp.spawn.mockReturnValue(proc);
    const resultP = runCommand(shell, {
      command: "ls",
      working_directory: join(workspace, "sub"),
    });
    proc.emit("exit", 0);
    await resultP;

    const script = ((cp.spawn.mock.calls[0]?.[1] ?? []) as string[])[5] ?? "";
    expect(script).toContain(`cd -- '${join(realpathSync(workspace), "sub")}'`);
  });

  it("gives the shell a home of its own, and the runner's real one read-only", async () => {
    vi.stubEnv("CI", "true");
    const home = mkdtempSync(join(tmpdir(), "sbx-runner-home-"));
    const workspace = join(home, "work", "repo");
    mkdirSync(workspace, { recursive: true });
    vi.stubEnv("HOME", home);
    vi.stubEnv("GITHUB_WORKSPACE", workspace);
    vi.stubEnv("XDG_CONFIG_HOME", join(home, ".config"));
    const script = await sandboxScript();

    // the home is bound recursively, then only the top mount is made read-only, then the
    // checkout and the temp dir (the agent's workspaces under it) are made writable again
    const homeRo = script.indexOf(`'/usr/bin/mount' -o remount,bind,ro '${home}'`);
    const checkoutRw = script.indexOf(`'/usr/bin/mount' -o remount,bind,rw '${workspace}'`);
    expect(script).toContain(`'/usr/bin/mount' --rbind '${home}' '${home}'`);
    expect(homeRo).toBeGreaterThan(-1);
    expect(checkoutRw).toBeGreaterThan(homeRo);
    expect(script).toContain(`the sandbox could not make ${home} read-only`);

    const spawnOptions = (cp.spawn.mock.calls[0] ?? [])[2] as { env: Record<string, string> };
    const env = spawnOptions.env;
    const shellHome = join(tempDir, "shell-home");
    expect(env.HOME).toBe(shellHome);
    expect(env.XDG_CONFIG_HOME).toBe(join(shellHome, ".config"));
    expect(env.XDG_DATA_HOME).toBe(join(shellHome, ".local", "share"));
    expect(env.XDG_CACHE_HOME).toBe(join(shellHome, ".cache"));
    expect(env.XDG_STATE_HOME).toBe(join(shellHome, ".local", "state"));
    expect(env.XDG_RUNTIME_DIR).toBe(join(shellHome, ".run"));
    expect(existsSync(join(shellHome, ".config"))).toBe(true);
    expect(Object.values(env)).not.toContain(home);
  });

  it("covers the sockets of the host's daemons, so the shell cannot reach the resolver or the buses", async () => {
    vi.stubEnv("CI", "true");
    const script = await sandboxScript();

    // a unix socket crosses the shell's network namespace: systemd-resolved's varlink socket
    // is a DNS channel the proxy never sees, and the buses reach resolved and systemd
    for (const dir of ["/run/systemd", "/run/dbus", "/run/nscd", "/var/run/nscd", "/run/user"]) {
      expect(script).toContain(`${dir}/**`);
    }
    expect(script).toContain(`[ -S "$s" ] && '/usr/bin/mount' --bind /dev/null "$s" 2>/dev/null`);
    // before the shell's own work begins
    expect(script.indexOf("globstar")).toBeLessThan(script.indexOf(" ls"));
  });

  it("seals the action's own root with its node_modules, and binds its ancestors", async () => {
    vi.stubEnv("CI", "true");
    const actionRoot = join(
      mkdtempSync(join(tmpdir(), "sbx-action-root-")),
      "_actions",
      "example-org",
      "example-action",
      "abc123",
    );
    mkdirSync(join(actionRoot, "node_modules"), { recursive: true });
    vi.stubEnv("GITHUB_ACTION_PATH", actionRoot);
    const script = await sandboxScript();

    expect(script).toContain(`'/usr/bin/mount' --bind '${actionRoot}' '${actionRoot}'`);
    expect(script).toContain(`'/usr/bin/mount' -o remount,bind,ro '${actionRoot}'`);
    for (const ancestor of [dirname(actionRoot), dirname(dirname(actionRoot))]) {
      expect(script).toContain(`'/usr/bin/mount' --rbind '${ancestor}' '${ancestor}'`);
      expect(script.indexOf(`--rbind '${ancestor}'`)).toBeLessThan(
        script.indexOf(`--bind '${actionRoot}'`),
      );
    }
  });

  it("leaves an action that runs from the checkout or temp dir writable", async () => {
    vi.stubEnv("CI", "true");
    vi.stubEnv("GITHUB_ACTION_PATH", tempDir);
    const script = await sandboxScript();
    expect(script).not.toContain(`remount,bind,ro '${tempDir}'`);
  });

  it("seals every PATH entry under the temp dir, not just the corepack shim dir", async () => {
    vi.stubEnv("CI", "true");
    const shim = join(tempDir, "pm-bin");
    const tools = join(tempDir, "tools", "bin");
    for (const dir of [shim, tools]) mkdirSync(dir, { recursive: true });
    vi.stubEnv("PATH", `${tools}:${shim}:${process.env.PATH ?? ""}`);
    const script = await sandboxScript();

    for (const dir of [shim, tools]) {
      expect(script).toContain(`'/usr/bin/mount' --bind '${dir}' '${dir}'`);
      expect(script).toContain(`'/usr/bin/mount' -o remount,bind,ro '${dir}'`);
    }
    const toolsRoot = join(tempDir, "tools");
    expect(script).toContain(`--rbind '${toolsRoot}' '${toolsRoot}'`);
  });

  it("creates and seals a temp-dir PATH entry that does not exist yet", async () => {
    vi.stubEnv("CI", "true");
    const later = join(tempDir, "setup", "bin");
    vi.stubEnv("PATH", `${later}:${process.env.PATH ?? ""}`);
    const script = await sandboxScript();

    expect(existsSync(later)).toBe(true);
    expect(script).toContain(`'/usr/bin/mount' -o remount,bind,ro '${later}'`);
  });

  it("refuses to start the shell when the host cannot make a path safe to seal", async () => {
    vi.stubEnv("CI", "true");
    hostOverrides = {
      sealedPaths: () => {
        throw new Error("the host's config cannot be sealed");
      },
    };
    cp.spawnSync.mockReturnValueOnce({ status: 1 }).mockReturnValue({ status: 0 });
    const shell = await loadShell();
    await expect(runCommand(shell, { command: "ls" })).rejects.toThrow(/cannot be sealed/);

    expect(cp.spawn).not.toHaveBeenCalled();
  });

  it("removes every proc layer with a recursive umount before mounting a fresh one", async () => {
    vi.stubEnv("CI", "true");
    cp.spawnSync.mockReturnValueOnce({ status: 1 }).mockReturnValue({ status: 0 });
    const shell = await loadShell();
    const proc = new FakeProc();
    cp.spawn.mockReturnValue(proc);
    const resultP = runCommand(shell, { command: "ls" });
    proc.emit("exit", 0);
    await resultP;

    const script = ((cp.spawn.mock.calls[0]?.[1] ?? []) as string[])[5] ?? "";
    const drain = script.indexOf("'/usr/bin/umount' -R /proc");
    const fresh = script.indexOf("'/usr/bin/mount' -t proc proc /proc");
    expect(drain).toBeGreaterThan(-1);
    // drained in a loop that ends when umount has nothing left to remove, before the fresh mount
    expect(script.slice(script.lastIndexOf("for _ in", drain), drain)).toContain("do ");
    expect(script.slice(drain, fresh)).toContain("|| break; done;");
    expect(drain).toBeLessThan(fresh);
  });

  it("drops privileges back to the user under sudo-unshare with a scrubbed env", async () => {
    vi.stubEnv("CI", "true");
    cp.spawnSync.mockReturnValueOnce({ status: 0 });
    const shell = await loadShell();
    const proc = new FakeProc();
    cp.spawn.mockReturnValue(proc);
    const resultP = runCommand(shell, {
      command: "make build",
    });
    proc.emit("exit", 0);
    await resultP;

    const call = cp.spawn.mock.calls[0] ?? [];
    // every program by absolute path; sudo's own environment is empty
    expect(call[0]).toBe("/usr/bin/sudo");
    const args = call[1] as string[];
    expect(args[0]).toBe("/usr/bin/env");
    // the root phase runs with a PATH of root-owned directories only
    expect(args[1]).toBe("PATH=/usr/sbin:/usr/bin:/sbin:/bin");
    // root's env is the trusted PATH, and the command's own PATH only as SANDBOX_PATH
    expect(args.some((a) => a.startsWith("SANDBOX_PATH="))).toBe(true);
    expect(args.filter((a) => a.startsWith("PATH="))).toHaveLength(1);
    const unshareIdx = args.indexOf("/usr/bin/unshare");
    expect(unshareIdx).toBeGreaterThan(0);
    const script = args[args.length - 1] ?? "";
    // the drop is setpriv with no_new_privs, so the runner user cannot `sudo` back to root
    // and undo the mounts above; `su -p` kept passwordless sudo working
    const { uid, gid } = userInfo();
    expect(script).toContain(
      `exec '/usr/bin/setpriv' --reuid=${uid} --regid=${gid} --clear-groups --no-new-privs -- '/usr/bin/bash' -c`,
    );
    expect(script).not.toContain("su -p");
    // the command's PATH is restored inside the dropped shell, after the root-phase setup
    expect(script.startsWith("export PATH='/usr/sbin:/usr/bin:/sbin:/bin';")).toBe(true);
    expect(script.indexOf("exec '/usr/bin/setpriv'")).toBeLessThan(script.indexOf("SANDBOX_PATH"));
    expect(script).toContain("make build");
    // spawn options env is emptied — the command's env goes down the launcher's stdin
    const opts = call[2] as { env: Record<string, string> };
    expect(opts.env).toEqual({});
  });

  it("probes the sudo-unshare sandbox with the same no_new_privs drop it will use", async () => {
    vi.stubEnv("CI", "true");
    cp.spawnSync.mockReturnValueOnce({ status: 0 });
    const shell = await loadShell();
    const proc = new FakeProc();
    cp.spawn.mockReturnValue(proc);
    const resultP = runCommand(shell, { command: "ls" });
    proc.emit("exit", 0);
    await resultP;

    const [cmd, probeArgs] = cp.spawnSync.mock.calls[0] ?? [];
    expect(cmd).toBe("/usr/bin/sudo");
    expect(probeArgs).toEqual([
      "/usr/bin/unshare",
      "--pid",
      "--fork",
      "--mount-proc",
      "/usr/bin/setpriv",
      ...shell.dropPrivilegesArgs(userInfo().uid, userInfo().gid),
      "true",
    ]);
    expect(probeArgs).toContain("--no-new-privs");
  });

  it("treats a host whose setpriv probe fails as having no sandbox, and refuses in CI", async () => {
    vi.stubEnv("CI", "true");
    cp.spawnSync.mockReturnValue({ status: 1 });
    const shell = await loadShell();
    expect(shell.getSandboxMethod()).toBe("none");
  });

  it("wraps the command in an in-namespace coreutils timeout under sudo-unshare", async () => {
    vi.stubEnv("CI", "true");
    cp.spawnSync.mockReturnValueOnce({ status: 0 });
    const shell = await loadShell();
    const proc = new FakeProc();
    cp.spawn.mockReturnValue(proc);
    const resultP = runCommand(shell, {
      command: "make build",
      timeout: 5000,
    });
    proc.emit("exit", 0);
    await resultP;

    const args = (cp.spawn.mock.calls[0] ?? [])[1] as string[];
    const script = args[args.length - 1] ?? "";
    // timeout runs as the user, inside setpriv, so it can kill the root-owned group; it and the
    // bash it starts are found by absolute path, never on the command's own PATH
    expect(script).toMatch(
      /'\\''\/usr\/bin\/timeout'\\'' --kill-after=5 --signal=TERM 5s '\\''\/usr\/bin\/bash'\\'' -c /,
    );
    expect(script).not.toMatch(/(^|[^/\w])timeout --kill-after/);
    expect(script).toContain("make build");
    // ...and it sits after the PATH restore, inside the bash -c payload
    expect(script.indexOf("/usr/bin/timeout")).toBeGreaterThan(script.indexOf("export PATH="));
  });

  it("keeps loader and shell-startup variables out of the environment root runs with, and still gives them to the command", async () => {
    vi.stubEnv("CI", "true");
    cp.spawnSync.mockReturnValueOnce({ status: 0 });
    const shell = await loadShell();
    const proc = new FakeProc();
    cp.spawn.mockReturnValue(proc);
    const run = shell.runSandboxed({
      command: "make build",
      env: {
        ...shell.shellEnv("restricted"),
        LD_PRELOAD: "/work/repo/evil.so",
        LD_LIBRARY_PATH: "/work/repo/lib",
        BASH_ENV: "/work/repo/rc",
        SHELLOPTS: "xtrace",
        PS4: "$(id)",
        "BASH_FUNC_foo%%": "() { id; }",
        KEEP_ME: "it's fine",
      },
      cwd: shell.resolveShellWorkingDirectory(undefined),
      timeout: 5000,
    });
    proc.emit("exit", 0);
    await run;

    const args = (cp.spawn.mock.calls[0] ?? [])[1] as string[];
    const script = args[args.length - 1] ?? "";
    // none of them is an argument: root's `env`, `unshare` and `bash` have an environment of
    // PATH and SANDBOX_PATH, and the rest goes down stdin to the shell that has already dropped
    // (see runner.envChannel.test.ts for the stream and its reader)
    const rootEnv = args.filter((a) => /^[A-Za-z_][A-Za-z0-9_]*=/.test(a));
    expect(rootEnv.map((a) => a.slice(0, a.indexOf("=")))).toEqual(["PATH", "SANDBOX_PATH"]);
    expect(args.join("\n")).not.toContain("BASH_FUNC_");
    for (const name of ["LD_PRELOAD", "LD_LIBRARY_PATH", "BASH_ENV", "SHELLOPTS", "PS4"]) {
      expect(args.join("\n"), name).not.toContain(name);
    }
    expect(script).toContain("make build");
    // the dropped shell reads its environment before anything else of the command runs
    expect(script.indexOf("read -r -d")).toBeGreaterThan(script.indexOf("exec "));
    expect(script.indexOf("read -r -d")).toBeLessThan(script.indexOf("SANDBOX_PATH:-"));
  });

  it("does not wrap background procs (no timeout) in a coreutils timeout", async () => {
    vi.stubEnv("CI", "true");
    cp.spawnSync.mockReturnValueOnce({ status: 0 });
    const shell = await loadShell();
    const proc = new FakeProc();
    proc.pid = 4242;
    cp.spawn.mockReturnValue(proc);
    await startCommand(shell, "npm run dev");
    const args = (cp.spawn.mock.calls[0] ?? [])[1] as string[];
    const script = args[args.length - 1] ?? "";
    expect(script).not.toContain("timeout --kill-after");
    expect(script).toContain("npm run dev");
  });

  it("refuses to run unsandboxed in CI", async () => {
    vi.stubEnv("CI", "true");
    cp.spawnSync.mockReturnValue({ status: 1 }); // both probes fail
    const shell = await loadShell();
    await expect(
      runCommand(shell, {
        command: "ls",
      }),
    ).rejects.toThrow("pid namespace isolation is required in CI");
    expect(cp.spawn).not.toHaveBeenCalled();
  });

  it("falls back to `git rev-parse --show-toplevel` when GITHUB_WORKSPACE is unset", async () => {
    vi.stubEnv("CI", "true");
    vi.stubEnv("GITHUB_WORKSPACE", "");
    cp.spawnSync.mockImplementation((cmd: string) => {
      if (cmd === "/usr/bin/sudo") return { status: 1 };
      if (cmd === "/usr/bin/git") return { status: 0, stdout: "/resolved/root\n" };
      return { status: 0 };
    });
    const shell = await loadShell();
    const proc = new FakeProc();
    cp.spawn.mockReturnValue(proc);
    const resultP = runCommand(shell, {
      command: "ls",
    });
    proc.emit("exit", 0);
    await resultP;
    const args = (cp.spawn.mock.calls[0] ?? [])[1] as string[];
    expect(args[5] ?? "").toContain("'/resolved/root/.git'");
    expect(cp.spawnSync).toHaveBeenCalledWith(
      "/usr/bin/git",
      ["rev-parse", "--show-toplevel"],
      // the host's own git, outside the sandbox, reads no user, system or environment config
      expect.objectContaining({
        encoding: "utf-8",
        env: expect.objectContaining({
          GIT_CONFIG_GLOBAL: "/dev/null",
          GIT_CONFIG_NOSYSTEM: "1",
          GIT_CONFIG_PARAMETERS: "",
          GIT_CONFIG_COUNT: "1",
          GIT_CONFIG_KEY_0: "safe.directory",
          GIT_CONFIG_VALUE_0: "*",
        }),
      }),
    );
  });

  it("seals the git directory of the checkout the host runs in, not only the workspace root's", async () => {
    // actions/checkout `path: repo` plus a working directory in it: GITHUB_WORKSPACE has no .git
    vi.stubEnv("CI", "true");
    vi.stubEnv("GITHUB_WORKSPACE", "/work");
    cp.spawnSync.mockImplementation((cmd: string, args: string[]) => {
      if (cmd === "/usr/bin/sudo") return { status: 1 };
      if (cmd.endsWith("/git") && args[0] === "rev-parse") {
        return { status: 0, stdout: "/work/repo/.git\n/work/repo/.git\n/work/repo\n" };
      }
      return { status: 0 };
    });
    const shell = await loadShell();
    const proc = new FakeProc();
    cp.spawn.mockReturnValue(proc);
    const resultP = runCommand(shell, { command: "ls" });
    proc.emit("exit", 0);
    await resultP;
    const script = ((cp.spawn.mock.calls[0] ?? [])[1] as string[])[5] ?? "";
    expect(script).toContain("--bind '/work/repo/.git' '/work/repo/.git'");
    expect(script).toContain("-o remount,bind,ro '/work/repo/.git'");
    expect(cp.spawnSync).toHaveBeenCalledWith(
      "/usr/bin/git",
      ["rev-parse", "--absolute-git-dir", "--git-common-dir", "--show-toplevel"],
      expect.objectContaining({
        env: expect.objectContaining({
          GIT_CONFIG_GLOBAL: "/dev/null",
          GIT_CONFIG_NOSYSTEM: "1",
          GIT_CONFIG_PARAMETERS: "",
          GIT_CONFIG_COUNT: "1",
          GIT_CONFIG_KEY_0: "safe.directory",
          GIT_CONFIG_VALUE_0: "*",
        }),
      }),
    );
  });

  it("falls back to process.cwd() when the git probe yields nothing", async () => {
    vi.stubEnv("CI", "true");
    vi.stubEnv("GITHUB_WORKSPACE", "");
    // a repository of its own, not whatever the test process happens to run in (a copy of
    // this repository without `.git`, such as Stryker's sandbox or an unpacked tarball)
    const repo = join(tempDir, "cwd-repo");
    mkdirSync(join(repo, ".git"), { recursive: true });
    vi.spyOn(process, "cwd").mockReturnValue(repo);
    cp.spawnSync.mockImplementation((cmd: string) => {
      if (cmd === "/usr/bin/sudo") return { status: 1 };
      if (cmd.endsWith("/git")) return { status: 128, stdout: undefined };
      return { status: 0 };
    });
    const shell = await loadShell();
    const proc = new FakeProc();
    cp.spawn.mockReturnValue(proc);
    const resultP = runCommand(shell, {
      command: "ls",
    });
    proc.emit("exit", 0);
    await resultP;
    const args = (cp.spawn.mock.calls[0] ?? [])[1] as string[];
    expect(args[5] ?? "").toContain(`-o remount,bind,ro '${repo}/.git'`);
  });
});

describe("a runner with no host", () => {
  /** a fresh runner whose host was never set, under `policy` */
  async function loadHostless(
    policy: import("./allowList.ts").ShellNetworkPolicy,
  ): Promise<typeof import("./runner.ts")> {
    vi.resetModules();
    const network = await import("./network.ts");
    network.configureShellNetwork(policy);
    return import("./runner.ts");
  }

  it("starts nothing in CI, whatever the network, until a host is set", async () => {
    vi.stubEnv("CI", "true");
    // every probe passes: the sandbox and the network namespace are both there to be had
    cp.spawnSync.mockReturnValue({ status: 0 });
    const command = { command: "ls", env: { PATH: "/usr/bin" }, cwd: tempDir, timeout: 1000 };
    for (const mode of ["allowlist", "open"] as const) {
      const shell = await loadHostless({ mode, hosts: ["example.com"] });
      expect(shell.getSandboxMethod()).toBe("sudo-unshare");
      await expect(shell.runSandboxed(command), mode).rejects.toThrow("the sandbox has no host");
      await expect(shell.runSandboxed({ ...command, network: "none" }), mode).rejects.toThrow(
        "the sandbox has no host",
      );
      await expect(shell.startBackground(command), mode).rejects.toThrow("the sandbox has no host");
      expect(() => shell.runSandboxedOfflineSync({ ...command, maxBuffer: 1024 }), mode).toThrow(
        "the sandbox has no host",
      );
    }
    // nothing was launched: no command, and no probe of a launch either
    expect(cp.spawn).not.toHaveBeenCalled();
    for (const [program] of cp.spawnSync.mock.calls) {
      expect(program).toBe("/usr/bin/sudo");
    }
  });
});

describe("the git directories sealed without a trusted git", () => {
  /** run one command in CI under `unshare` from `cwd`; the script it was launched with, or the result. */
  async function launchFrom(cwd: string) {
    vi.stubEnv("CI", "true");
    vi.stubEnv("GITHUB_WORKSPACE", "/nonexistent-workspace");
    vi.spyOn(process, "cwd").mockReturnValue(cwd);
    cp.spawnSync.mockImplementation((cmd: string) => ({ status: cmd === "/usr/bin/sudo" ? 1 : 0 }));
    const shell = await loadShell();
    const proc = new FakeProc();
    cp.spawn.mockReturnValue(proc);
    const resultP = runCommand(shell, { command: "ls" }).then(
      (run) => ({ run, error: undefined }),
      (error: unknown) => ({ run: undefined, error: error as Error }),
    );
    proc.emit("exit", 0);
    const result = await resultP;
    const script = ((cp.spawn.mock.calls[0] ?? [])[1] as string[] | undefined)?.[5] ?? "";
    return { result, script };
  }

  const ranGit = () =>
    cp.spawnSync.mock.calls.some(
      ([cmd, args]) => String(cmd).endsWith("/git") && (args as string[])[0] === "rev-parse",
    );

  it("still seals the checkout's .git when there is no root-owned git", async () => {
    untrusted.add("git");
    const repo = join(tempDir, "repo");
    mkdirSync(join(repo, ".git"), { recursive: true });
    const { script } = await launchFrom(repo);
    expect(ranGit()).toBe(false);
    expect(script).toContain(`--bind '${repo}/.git' '${repo}/.git'`);
    expect(script).toContain(`-o remount,bind,ro '${repo}/.git'`);
  });

  it("finds a repository in a parent directory of where the host runs", async () => {
    untrusted.add("git");
    const repo = join(tempDir, "repo");
    const deep = join(repo, "packages", "app");
    mkdirSync(join(repo, ".git"), { recursive: true });
    mkdirSync(deep, { recursive: true });
    const { script } = await launchFrom(deep);
    expect(script).toContain(`-o remount,bind,ro '${repo}/.git'`);
  });

  it("follows a .git file to the directory it names and to that directory's commondir", async () => {
    untrusted.add("git");
    const main = join(tempDir, "main");
    const worktreeGit = join(main, ".git", "worktrees", "wt");
    const checkout = join(tempDir, "checkout");
    mkdirSync(worktreeGit, { recursive: true });
    mkdirSync(checkout, { recursive: true });
    writeFileSync(join(worktreeGit, "commondir"), "../..\n");
    writeFileSync(
      join(checkout, ".git"),
      `gitdir: ${join("..", "main", ".git", "worktrees", "wt")}\n`,
    );
    const { script } = await launchFrom(checkout);
    expect(script).toContain(`-o remount,bind,ro '${checkout}/.git'`);
    expect(script).toContain(`-o remount,bind,ro '${worktreeGit}'`);
    expect(script).toContain(`-o remount,bind,ro '${main}/.git'`);
  });

  it("adds what a root-owned git reports to what the walk found", async () => {
    const repo = join(tempDir, "repo");
    mkdirSync(join(repo, ".git"), { recursive: true });
    vi.stubEnv("CI", "true");
    vi.stubEnv("GITHUB_WORKSPACE", "/nonexistent-workspace");
    vi.spyOn(process, "cwd").mockReturnValue(repo);
    cp.spawnSync.mockImplementation((cmd: string, args: string[]) =>
      cmd === "/usr/bin/sudo"
        ? { status: 1 }
        : cmd.endsWith("/git") && args[0] === "rev-parse"
          ? { status: 0, stdout: "/elsewhere/gitdir\n/elsewhere/common\n/elsewhere\n" }
          : { status: 0 },
    );
    const shell = await loadShell();
    const proc = new FakeProc();
    cp.spawn.mockReturnValue(proc);
    const resultP = runCommand(shell, { command: "ls" });
    proc.emit("exit", 0);
    await resultP;
    const script = ((cp.spawn.mock.calls[0] ?? [])[1] as string[])[5] ?? "";
    expect(script).toContain(`-o remount,bind,ro '${repo}/.git'`);
    expect(script).toContain("-o remount,bind,ro '/elsewhere/gitdir'");
    expect(script).toContain("-o remount,bind,ro '/elsewhere/common'");
  });

  it("refuses to start the shell when a .git cannot be followed", async () => {
    untrusted.add("git");
    const repo = join(tempDir, "repo");
    mkdirSync(repo, { recursive: true });
    writeFileSync(join(repo, ".git"), "not a gitdir file\n");
    const { result } = await launchFrom(repo);
    expect(result.error).toBeDefined();
    expect(result.error?.message).toContain("refusing to start the shell with it unsealed");
    expect(cp.spawn).not.toHaveBeenCalled();
  });

  it("refuses to start the shell when a .git file names a directory that does not exist", async () => {
    untrusted.add("git");
    const repo = join(tempDir, "repo");
    mkdirSync(repo, { recursive: true });
    writeFileSync(join(repo, ".git"), "gitdir: ../missing\n");
    const { result } = await launchFrom(repo);
    expect(result.error).toBeDefined();
    expect(cp.spawn).not.toHaveBeenCalled();
  });
});

describe("resolveRepoRoot without a trusted git", () => {
  async function resolveFrom(cwd: string) {
    vi.stubEnv("GITHUB_WORKSPACE", "");
    vi.spyOn(process, "cwd").mockReturnValue(cwd);
    untrusted.add("git");
    const shell = await loadShell();
    return shell.resolveRepoRoot();
  }

  it("walks up for the .git and never runs git by name", async () => {
    const repo = join(tempDir, "repo");
    const deep = join(repo, "a", "b");
    mkdirSync(join(repo, ".git"), { recursive: true });
    mkdirSync(deep, { recursive: true });
    expect(await resolveFrom(deep)).toBe(repo);
    expect(cp.spawnSync).not.toHaveBeenCalled();
  });

  it("fails closed when no git answers and there is no .git above it", async () => {
    const lone = join(tempDir, "lone");
    mkdirSync(lone, { recursive: true });
    // tempDir lives under the system temp directory, which has no repository above it
    await expect(resolveFrom(lone)).rejects.toThrow("cannot find the git repository root");
  });
});

describe("background processes", () => {
  it("starts a detached background process and records its handle", async () => {
    const shell = await loadShell();
    const proc = new FakeProc();
    proc.pid = 4242;
    cp.spawn.mockReturnValue(proc);
    const started = await startCommand(shell, "npm run dev");
    expect(started.handle).toMatch(/^bg-[0-9a-f]{8}$/);
    expect(started.pid).toBe(4242);
    expect(proc.unref).toHaveBeenCalled();
    expect(cp.spawn.mock.calls[0]?.[2]).toMatchObject({ detached: true });
    expect(started.outputPath).toBe(join(tempDir, `${started.handle}.log`));
    expect(started.pidPath).toBe(join(tempDir, `${started.handle}.pid`));
    expect(existsSync(started.outputPath)).toBe(true);
    expect(existsSync(started.pidPath)).toBe(true);
    expect(readFileSync(started.pidPath, "utf-8")).toBe("4242\n");
  });

  it("errors with the host's own message when the temp dir is unset for a background process", async () => {
    vi.stubEnv("TEST_HOST_TEMP_DIR", "");
    const shell = await loadShell();
    await expect(startCommand(shell, "npm run dev")).rejects.toThrow("TEST_HOST_TEMP_DIR not set");
    expect(cp.spawn).not.toHaveBeenCalled();
  });

  it("errors when the background process fails to start (no pid)", async () => {
    const shell = await loadShell();
    const proc = new FakeProc();
    proc.pid = undefined;
    cp.spawn.mockReturnValue(proc);
    await expect(startCommand(shell, "npm run dev")).rejects.toThrow(
      "failed to start background process",
    );
  });

  it("killBackground escalates through sudo when running under sudo-unshare", async () => {
    vi.stubEnv("CI", "true");
    // both sandbox probes: unprivileged unshare fails, sudo unshare succeeds
    cp.spawnSync.mockReturnValueOnce({ status: 0 });
    const killSpy = vi.spyOn(process, "kill").mockImplementation(() => {
      throw new Error("EPERM");
    });
    try {
      const shell = await loadShell();
      const proc = new FakeProc();
      proc.pid = 777;
      cp.spawn.mockReturnValue(proc);
      await startCommand(shell, "npm run dev");
      await shell.killBackground(777);
      // unprivileged process.kill is bypassed for the root-owned group
      expect(killSpy).not.toHaveBeenCalled();
      expect(cp.spawnSync).toHaveBeenCalledWith(
        "/usr/bin/sudo",
        ["kill", "-TERM", "-777"],
        expect.objectContaining({ stdio: "ignore" }),
      );
      expect(cp.spawnSync).toHaveBeenCalledWith(
        "/usr/bin/sudo",
        ["kill", "-KILL", "-777"],
        expect.objectContaining({ stdio: "ignore" }),
      );
    } finally {
      killSpy.mockRestore();
    }
  });

  it("killBackground terminates the group", async () => {
    const killSpy = vi.spyOn(process, "kill").mockImplementation(() => true);
    try {
      const shell = await loadShell();
      await shell.killBackground(777);
      expect(killSpy).toHaveBeenCalledWith(-777, "SIGTERM");
      expect(killSpy).toHaveBeenCalledWith(-777, "SIGKILL");
    } finally {
      killSpy.mockRestore();
    }
  });

  describe("signalBackgroundGroup (end-of-run teardown and killBackground share it)", () => {
    it("goes through sudo under sudo-unshare, where a plain kill only gets EPERM", async () => {
      vi.stubEnv("CI", "true");
      cp.spawnSync.mockReturnValueOnce({ status: 0 });
      const killSpy = vi.spyOn(process, "kill").mockImplementation(() => {
        throw Object.assign(new Error("EPERM"), { code: "EPERM" });
      });
      try {
        const shell = await loadShell();
        // the sandbox method is probed lazily; run one call that resolves it
        expect(shell.getSandboxMethod()).toBe("sudo-unshare");
        const proc = new FakeProc();
        proc.pid = 555;
        cp.spawn.mockReturnValue(proc);
        await startCommand(shell, "npm run dev");

        shell.signalBackgroundGroup(555, "SIGTERM");

        expect(killSpy).not.toHaveBeenCalled();
        expect(cp.spawnSync).toHaveBeenCalledWith(
          "/usr/bin/sudo",
          ["kill", "-TERM", "-555"],
          expect.objectContaining({ stdio: "ignore" }),
        );
      } finally {
        killSpy.mockRestore();
      }
    });

    it("never runs `sudo kill` for a pid the sandbox did not start, or one that has exited", async () => {
      vi.stubEnv("CI", "true");
      cp.spawnSync.mockReturnValueOnce({ status: 0 });
      const shell = await loadShell();
      expect(shell.getSandboxMethod()).toBe("sudo-unshare");
      const proc = new FakeProc();
      proc.pid = 555;
      cp.spawn.mockReturnValue(proc);
      await startCommand(shell, "npm run dev");
      cp.spawnSync.mockClear();

      // 0 would be `-0`, 1 and -1 every process, and a pid nobody here started is not ours to kill
      for (const pid of [0, 1, -1, -555, 1.5, Number.NaN, 556]) {
        shell.signalBackgroundGroup(pid, "SIGKILL");
      }
      expect(cp.spawnSync).not.toHaveBeenCalled();

      // once it has exited its pid is free for another process to reuse
      proc.emit("exit", 0);
      shell.signalBackgroundGroup(555, "SIGKILL");
      expect(cp.spawnSync).not.toHaveBeenCalled();
    });

    it("kills the group directly otherwise, and treats an already-gone group as fine", async () => {
      const killSpy = vi.spyOn(process, "kill").mockImplementation(() => {
        throw Object.assign(new Error("ESRCH"), { code: "ESRCH" });
      });
      try {
        const shell = await loadShell();
        expect(() => shell.signalBackgroundGroup(556, "SIGKILL")).not.toThrow();
        expect(killSpy).toHaveBeenCalledWith(-556, "SIGKILL");
      } finally {
        killSpy.mockRestore();
      }
    });
  });

  describe("sandboxed children are tracked, so the host's own teardown reaches them", () => {
    it("tracks a sudo-unshare child with a signaller that goes through sudo, and untracks it on exit", async () => {
      vi.stubEnv("CI", "true");
      cp.spawnSync.mockReturnValueOnce({ status: 0 });
      const shell = await loadShell();
      const proc = new FakeProc();
      proc.pid = 4242;
      cp.spawn.mockReturnValue(proc);
      await startCommand(shell, "npm run dev");

      expect(tracking.trackChild).toHaveBeenCalledTimes(1);
      const options = tracking.trackChild.mock.calls[0]?.[0] as {
        child: unknown;
        killGroup: boolean;
        signalGroup?: (signal: "SIGTERM" | "SIGKILL") => void;
      };
      expect(options.child).toBe(proc);
      expect(options.killGroup).toBe(true);
      cp.spawnSync.mockClear();
      options.signalGroup?.("SIGKILL");
      expect(cp.spawnSync).toHaveBeenCalledWith(
        "/usr/bin/sudo",
        ["kill", "-KILL", "-4242"],
        expect.objectContaining({ stdio: "ignore" }),
      );

      expect(tracking.untrackChild).not.toHaveBeenCalled();
      proc.emit("exit", 0);
      expect(tracking.untrackChild).toHaveBeenCalledWith(proc);
    });

    it("tracks a plain unshare child as a group the host can signal itself", async () => {
      vi.stubEnv("CI", "true");
      cp.spawnSync.mockReturnValueOnce({ status: 1 }).mockReturnValue({ status: 0 });
      const shell = await loadShell();
      expect(shell.getSandboxMethod()).toBe("unshare");
      const proc = new FakeProc();
      cp.spawn.mockReturnValue(proc);
      await startCommand(shell, "npm run dev");
      expect(tracking.trackChild).toHaveBeenCalledWith({ child: proc, killGroup: true });
    });

    it("tracks a foreground command too", async () => {
      vi.stubEnv("CI", "true");
      cp.spawnSync.mockReturnValueOnce({ status: 0 });
      const shell = await loadShell();
      const proc = new FakeProc();
      cp.spawn.mockReturnValue(proc);
      const result = runCommand(shell, { command: "make build", timeout: 5000 });
      proc.emit("exit", 0);
      await result;
      expect(tracking.trackChild).toHaveBeenCalledTimes(1);
      expect(tracking.untrackChild).toHaveBeenCalledWith(proc);
    });

    it("tracks nothing outside CI, where there is no sandbox", async () => {
      const shell = await loadShell();
      const proc = new FakeProc();
      cp.spawn.mockReturnValue(proc);
      const result = runCommand(shell, { command: "ls", timeout: 5000 });
      proc.emit("exit", 0);
      await result;
      expect(tracking.trackChild).not.toHaveBeenCalled();
    });
  });
});
