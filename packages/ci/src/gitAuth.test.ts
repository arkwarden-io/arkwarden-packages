import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GIT_PROGRAM_PINS } from "@arkwarden/sandbox/shell";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GitAuthServer } from "./gitAuthServer.ts";

const execSyncMock = vi.fn();
const execFileSyncMock = vi.fn();
const readFileSyncMock = vi.fn();
const realpathSyncMock = vi.fn();
const lstatSyncMock = vi.fn();
const readlinkSyncMock = vi.fn();
const unlinkSyncMock = vi.fn();
const spawnMock = vi.fn();
const shellMock = vi.fn();

vi.mock("node:child_process", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:child_process")>()),
  execSync: (...args: unknown[]) => execSyncMock(...args),
  execFileSync: (...args: unknown[]) => execFileSyncMock(...args),
}));

vi.mock("node:fs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:fs")>()),
  readFileSync: (...args: unknown[]) => readFileSyncMock(...args),
  realpathSync: (...args: unknown[]) => realpathSyncMock(...args),
  lstatSync: (...args: unknown[]) => lstatSyncMock(...args),
  readlinkSync: (...args: unknown[]) => readlinkSyncMock(...args),
  unlinkSync: (...args: unknown[]) => unlinkSyncMock(...args),
}));

vi.mock("@arkwarden/sandbox/subprocess", () => ({
  spawn: (params: unknown) => spawnMock(params),
}));

vi.mock("@arkwarden/sandbox/shell", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@arkwarden/sandbox/shell")>()),
  $async: (...args: unknown[]) => shellMock(...args),
}));

vi.mock("@arkwarden/core/secrets", () => ({
  filterEnv: () => ({ PATH: "/usr/bin" }),
}));

type GitAuthModule = typeof import("./gitAuth.ts");

// resolveGit/setGitAuthServer mutate module-level state — each test gets a
// fresh module instance.
async function loadGitAuth(): Promise<GitAuthModule> {
  vi.resetModules();
  return await import("./gitAuth.ts");
}

function makeAuthServer(): GitAuthServer {
  return {
    port: 45678,
    scriptDir: "/tmp/askpass-dir",
    register: vi.fn(() => "code-1234"),
    revoke: vi.fn(),
    writeAskpassScript: vi.fn(() => "/tmp/askpass-test.js"),
    close: vi.fn(async () => {}),
    [Symbol.asyncDispose]: async () => {},
  };
}

/** loads a fresh module with resolveGit() done and a fake auth server installed. */
async function loadReadyGitAuth(): Promise<{ gitAuth: GitAuthModule; authServer: GitAuthServer }> {
  const gitAuth = await loadGitAuth();
  execSyncMock.mockReturnValueOnce("/usr/bin/git\n");
  realpathSyncMock.mockReturnValueOnce("/usr/libexec/git-core/git");
  readFileSyncMock.mockReturnValue(Buffer.from("git-binary-bytes"));
  gitAuth.resolveGit();
  const authServer = makeAuthServer();
  gitAuth.setGitAuthServer(authServer);
  return { gitAuth, authServer };
}

function okSpawnResult(overrides: Partial<Record<string, unknown>> = {}) {
  return { stdout: "ok\n", stderr: "", exitCode: 0, ...overrides };
}

/** what lstat reports for a directory entry: a symlink or a regular file, and its identity. */
type FakeEntry = { link: boolean; ino: bigint; mtimeNs: bigint };

/** the entries by path; an absent one makes lstat throw ENOENT. */
const entries = new Map<string, FakeEntry>();

function enoent(path: string): Error {
  return Object.assign(new Error(`ENOENT: ${path}`), { code: "ENOENT" });
}

beforeEach(() => {
  spawnMock.mockResolvedValue(okSpawnResult());
  // implementations set by one test (path-keyed lookups) must not reach the next
  for (const mock of [execSyncMock, realpathSyncMock, readFileSyncMock, readlinkSyncMock]) {
    mock.mockReset();
  }
  entries.clear();
  lstatSyncMock.mockImplementation((path: string) => {
    const entry = entries.get(path);
    if (!entry) throw enoent(path);
    return {
      dev: 1n,
      ino: entry.ino,
      size: 20n,
      mtimeNs: entry.mtimeNs,
      ctimeNs: entry.mtimeNs,
      isSymbolicLink: () => entry.link,
    };
  });
  // no `--exec-path` output: no remote helpers to pin unless a test sets one
  execFileSyncMock.mockReturnValue("");
});

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
});

describe("resolveGit / verifyGitBinary", () => {
  it("resolves the git path through which/where + realpath and fingerprints it", async () => {
    const { gitAuth } = await loadReadyGitAuth();
    // resolveGit() uses `where` on Windows and `which` elsewhere — the action runs
    // on Linux, but this repo is developed on Windows, so pin the lookup to the
    // host's expected command rather than hardcoding the POSIX one (which made
    // this assertion pass on CI and fail on every maintainer's machine).
    const expectedLookup = process.platform === "win32" ? "where git" : "which git";
    expect(execSyncMock).toHaveBeenCalledWith(expectedLookup, { encoding: "utf-8" });
    expect(realpathSyncMock).toHaveBeenCalledWith("/usr/bin/git");

    await gitAuth.$git("fetch", ["origin"], { token: "tok" });
    const spawnParams = spawnMock.mock.calls[0]?.[0] as { cmd: string };
    expect(spawnParams.cmd).toBe("/usr/libexec/git-core/git");
  });

  it("uses `where` on Windows and takes the first match", async () => {
    const gitAuth = await loadGitAuth();
    vi.spyOn(process, "platform", "get").mockReturnValue("win32");
    // `where` prints one match per line, CRLF-terminated.
    execSyncMock.mockReturnValueOnce("C:\\tools\\git\\git.exe\r\nC:\\other\\git.exe\r\n");
    realpathSyncMock.mockReturnValueOnce("C:\\tools\\git\\git.exe");
    readFileSyncMock.mockReturnValue(Buffer.from("git-binary-bytes"));

    gitAuth.resolveGit();

    expect(execSyncMock).toHaveBeenCalledWith("where git", { encoding: "utf-8" });
    expect(realpathSyncMock).toHaveBeenCalledWith("C:\\tools\\git\\git.exe");
  });

  it("throws when the lookup finds no git on PATH", async () => {
    const gitAuth = await loadGitAuth();
    vi.spyOn(process, "platform", "get").mockReturnValue("linux");
    execSyncMock.mockReturnValueOnce("\n");

    // Fail loudly here rather than letting realpathSync("") throw something
    // unrelated deeper in the call stack.
    expect(() => gitAuth.resolveGit()).toThrow("git not found on PATH");
  });

  it("$git refuses to run before resolveGit()", async () => {
    const gitAuth = await loadGitAuth();
    await expect(gitAuth.$git("fetch", ["origin"], { token: "tok" })).rejects.toThrow(
      /git binary not initialized/,
    );
  });

  it("$git refuses to run when the binary hash changed since startup", async () => {
    const { gitAuth } = await loadReadyGitAuth();
    readFileSyncMock.mockReturnValue(Buffer.from("tampered-binary-bytes"));
    await expect(gitAuth.$git("push", ["origin", "main"], { token: "tok" })).rejects.toThrow(
      /git binary tampered/,
    );
    expect(spawnMock).not.toHaveBeenCalled();
  });

  it("verifiedGitPath() returns the realpath pinned by resolveGit()", async () => {
    const { gitAuth } = await loadReadyGitAuth();
    expect(gitAuth.verifiedGitPath()).toBe("/usr/libexec/git-core/git");
    // and never re-resolves from PATH
    expect(execSyncMock).toHaveBeenCalledTimes(1);
  });

  it("verifiedGitPath() re-hashes the pinned path on every call, never a cached result", async () => {
    const { gitAuth } = await loadReadyGitAuth();
    readFileSyncMock.mockClear();
    gitAuth.verifiedGitPath();
    gitAuth.verifiedGitPath();
    expect(readFileSyncMock).toHaveBeenCalledTimes(2);
    expect(readFileSyncMock).toHaveBeenLastCalledWith("/usr/libexec/git-core/git");
  });

  it("verifiedGitPath() throws before resolveGit()", async () => {
    const gitAuth = await loadGitAuth();
    expect(() => gitAuth.verifiedGitPath()).toThrow(/git binary not initialized/);
  });

  it("verifiedGitPath() throws when the binary hash changed since startup", async () => {
    const { gitAuth } = await loadReadyGitAuth();
    readFileSyncMock.mockReturnValue(Buffer.from("tampered-binary-bytes"));
    expect(() => gitAuth.verifiedGitPath()).toThrow(/git binary tampered/);
  });

  describe("remote helpers", () => {
    const git = "/usr/libexec/git-core/git";
    const execPath = "/usr/libexec/git-core";
    const https = `${execPath}/git-remote-https`;
    const target = "/usr/lib/git-helpers/remote-curl";

    /** where each path resolves to, and the bytes of each file: what the fake disk holds. */
    const resolves = new Map<string, string>();
    const bytes = new Map<string, string>();
    const links = new Map<string, string>();

    /** a disk with git, and git-remote-https as a symlink to a file elsewhere. */
    function setUpDisk(): void {
      resolves.clear();
      bytes.clear();
      links.clear();
      resolves.set("/usr/bin/git", git);
      resolves.set(https, target);
      links.set(https, "../../lib/git-helpers/remote-curl");
      entries.set(https, { link: true, ino: 10n, mtimeNs: 1n });
      bytes.set(git, "git-binary-bytes");
      bytes.set(target, "https-helper-bytes");
      realpathSyncMock.mockImplementation((p: string) => {
        const resolved = resolves.get(p);
        if (resolved === undefined) throw enoent(p);
        return resolved;
      });
      readlinkSyncMock.mockImplementation((p: string) => {
        const link = links.get(p);
        if (link === undefined) throw enoent(p);
        return link;
      });
      readFileSyncMock.mockImplementation((p: string) => Buffer.from(bytes.get(p) ?? ""));
    }

    async function loadWithHelper(): Promise<GitAuthModule> {
      const gitAuth = await loadGitAuth();
      setUpDisk();
      execSyncMock.mockReturnValueOnce("/usr/bin/git\n");
      execFileSyncMock.mockReturnValue(`${execPath}\n`);
      gitAuth.resolveGit();
      return gitAuth;
    }

    it("asks the pinned git for its exec path, with the filtered environment", async () => {
      await loadWithHelper();
      expect(execFileSyncMock).toHaveBeenCalledWith(git, ["--exec-path"], {
        encoding: "utf-8",
        env: { PATH: "/usr/bin" },
      });
    });

    it("accepts helpers that are as they were pinned, hashing the one behind the link each time", async () => {
      const gitAuth = await loadWithHelper();
      readFileSyncMock.mockClear();
      expect(gitAuth.verifiedGitPath()).toBe(git);
      expect(gitAuth.verifiedGitPath()).toBe(git);
      // per call: git, and the file the link leads to (git-remote-http is not installed)
      expect(readFileSyncMock.mock.calls.map((c) => c[0])).toEqual([git, target, git, target]);
    });

    it("refuses a helper whose file was replaced behind a symlink that did not change", async () => {
      const gitAuth = await loadWithHelper();
      bytes.set(target, "replaced-helper-bytes");
      expect(() => gitAuth.verifiedGitPath()).toThrow(/git helper tampered: expected sha256/);
      // and keeps refusing: nothing was recorded as good
      expect(() => gitAuth.verifiedGitPath()).toThrow(/git helper tampered/);
    });

    it("refuses a symlink that was re-pointed, even at a file with the same bytes", async () => {
      const gitAuth = await loadWithHelper();
      const other = "/tmp/agent/remote-curl";
      links.set(https, other);
      resolves.set(https, other);
      bytes.set(other, "https-helper-bytes");
      expect(() => gitAuth.verifiedGitPath()).toThrow(/the link pointed to \.\.\/\.\.\/lib/);
    });

    it("refuses a link whose target changed further down the chain", async () => {
      const gitAuth = await loadWithHelper();
      // the first link is the same, but the chain behind it now ends elsewhere
      resolves.set(https, "/tmp/agent/remote-curl");
      bytes.set("/tmp/agent/remote-curl", "https-helper-bytes");
      expect(() => gitAuth.verifiedGitPath()).toThrow(/it resolved to/);
    });

    it("refuses an entry that was replaced by another with the same target and bytes", async () => {
      const gitAuth = await loadWithHelper();
      entries.set(https, { link: true, ino: 11n, mtimeNs: 1n });
      expect(() => gitAuth.verifiedGitPath()).toThrow(/the entry was replaced/);
    });

    it("refuses a link that was rewritten in place (new mtime)", async () => {
      const gitAuth = await loadWithHelper();
      entries.set(https, { link: true, ino: 10n, mtimeNs: 2n });
      expect(() => gitAuth.verifiedGitPath()).toThrow(/the entry was replaced/);
    });

    it("refuses when the helper is gone", async () => {
      const gitAuth = await loadWithHelper();
      entries.delete(https);
      expect(() => gitAuth.verifiedGitPath()).toThrow(
        /git helper tampered: it can no longer be read/,
      );
    });

    it("pins a helper that is a regular file by its contents, and tolerates a touch", async () => {
      const gitAuth = await loadGitAuth();
      setUpDisk();
      // a regular file at the path git runs
      resolves.set(https, https);
      links.delete(https);
      entries.set(https, { link: false, ino: 10n, mtimeNs: 1n });
      bytes.set(https, "https-helper-bytes");
      execSyncMock.mockReturnValueOnce("/usr/bin/git\n");
      execFileSyncMock.mockReturnValue(`${execPath}\n`);
      gitAuth.resolveGit();

      entries.set(https, { link: false, ino: 10n, mtimeNs: 99n });
      expect(gitAuth.verifiedGitPath()).toBe(git);

      bytes.set(https, "replaced-helper-bytes");
      expect(() => gitAuth.verifiedGitPath()).toThrow(/git helper tampered: expected sha256/);
    });

    it("still resolves git when the exec path cannot be read", async () => {
      const gitAuth = await loadGitAuth();
      execSyncMock.mockReturnValueOnce("/usr/bin/git\n");
      execFileSyncMock.mockImplementation(() => {
        throw new Error("spawn failed");
      });
      realpathSyncMock.mockReturnValueOnce(git);
      readFileSyncMock.mockReturnValue(Buffer.from("git-binary-bytes"));
      gitAuth.resolveGit();
      expect(gitAuth.verifiedGitPath()).toBe(git);
    });
  });

  it("$git refuses to run before setGitAuthServer()", async () => {
    const gitAuth = await loadGitAuth();
    execSyncMock.mockReturnValueOnce("/usr/bin/git\n");
    realpathSyncMock.mockReturnValueOnce("/usr/bin/git");
    readFileSyncMock.mockReturnValue(Buffer.from("git-binary-bytes"));
    gitAuth.resolveGit();
    await expect(gitAuth.$git("fetch", ["origin"], { token: "tok" })).rejects.toThrow(
      /git auth server not initialized/,
    );
  });
});

describe("$git invocation hardening", () => {
  it("pins core.hooksPath=/dev/null by default (security control)", async () => {
    const { gitAuth } = await loadReadyGitAuth();
    await gitAuth.$git("push", ["origin", "feature"], { token: "tok" });

    const spawnParams = spawnMock.mock.calls[0]?.[0] as { args: string[] };
    const args = spawnParams.args;
    const hooksFlagIndex = args.indexOf("core.hooksPath=/dev/null");
    expect(hooksFlagIndex).toBeGreaterThan(0);
    expect(args[hooksFlagIndex - 1]).toBe("-c");
    // the pin must come BEFORE the subcommand so it acts as a config override
    expect(hooksFlagIndex).toBeLessThan(args.indexOf("push"));
  });

  it("keeps the hooksPath pin when disableHooks is explicitly true", async () => {
    const { gitAuth } = await loadReadyGitAuth();
    await gitAuth.$git("push", ["origin", "feature"], { token: "tok", disableHooks: true });

    const spawnParams = spawnMock.mock.calls[0]?.[0] as { args: string[] };
    expect(spawnParams.args).toContain("core.hooksPath=/dev/null");
  });

  it("omits the hooksPath pin only when disableHooks is explicitly false", async () => {
    const { gitAuth } = await loadReadyGitAuth();
    await gitAuth.$git("push", ["origin", "feature"], { token: "tok", disableHooks: false });

    const spawnParams = spawnMock.mock.calls[0]?.[0] as { args: string[] };
    expect(spawnParams.args).not.toContain("core.hooksPath=/dev/null");
    // the other -c overrides stay in place regardless
    expect(spawnParams.args).toContain("credential.helper=");
  });

  it("passes the full defense-in-depth -c overrides and askpass env", async () => {
    vi.stubEnv("GITHUB_SERVER_URL", "https://github.com");
    const { gitAuth, authServer } = await loadReadyGitAuth();
    const result = await gitAuth.$git("fetch", ["origin", "main"], {
      token: "tok",
      cwd: "/work/repo",
    });

    expect(result).toEqual({ stdout: "ok", stderr: "" });
    expect(authServer.register).toHaveBeenCalledWith("tok");
    expect(authServer.writeAskpassScript).toHaveBeenCalledWith("code-1234", undefined);

    const spawnParams = spawnMock.mock.calls[0]?.[0] as {
      args: string[];
      cwd: string;
      env: Record<string, string>;
    };
    expect(spawnParams.cwd).toBe("/work/repo");
    expect(spawnParams.args).toEqual([
      ...GIT_PROGRAM_PINS,
      "-c",
      "http.sslVerify=true",
      "-c",
      "http.https://github.com/.sslVerify=true",
      "-c",
      "safe.directory=/work/repo",
      "-c",
      "http.proxy=",
      "-c",
      "http.proxyAuthMethod=anyauth",
      "-c",
      "http.sslCAInfo=:(optional)",
      "-c",
      "http.sslCAPath=:(optional)",
      "-c",
      "http.proxySSLCAInfo=",
      "-c",
      "core.hooksPath=/dev/null",
      "fetch",
      "--no-recurse-submodules",
      "origin",
      "main",
    ]);
    expect(spawnParams.env.GIT_ASKPASS).toBe("/tmp/askpass-test.js");
    expect(spawnParams.env.GIT_TERMINAL_PROMPT).toBe("0");
    expect(spawnParams.env.GIT_CONFIG_COUNT).toBe("0");
    // `core.gitProxy` cannot be pinned by a flag; an empty variable turns it off
    expect(spawnParams.env.GIT_PROXY_COMMAND).toBe("");
    expect(spawnParams.env.GIT_CONFIG_PARAMETERS).toBe("");
    // the user and system config are not read
    expect(spawnParams.env.GIT_CONFIG_NOSYSTEM).toBe("1");
    expect(spawnParams.env.GIT_CONFIG_GLOBAL).toBe(
      process.platform === "win32" ? "NUL" : "/dev/null",
    );
    // a stalled remote is bounded, and killed as a group
    expect(spawnParams).toMatchObject({ timeout: 30 * 60_000, killGroup: true });
    // token must never appear in the subprocess env
    expect(Object.values(spawnParams.env)).not.toContain("tok");
  });

  it("revokes the code it registered when the askpass script cannot be written", async () => {
    const { gitAuth, authServer } = await loadReadyGitAuth();
    vi.mocked(authServer.writeAskpassScript).mockImplementationOnce(() => {
      throw new Error("ENOSPC");
    });
    await expect(
      gitAuth.$git("fetch", ["origin", "main"], { token: "tok", cwd: "/work/repo" }),
    ).rejects.toThrow("ENOSPC");
    expect(authServer.revoke).toHaveBeenCalledWith("code-1234");
    expect(spawnMock).not.toHaveBeenCalled();
  });

  it("pins sslVerify for the host too, in the scope a URL-scoped key in .git/config would win in", async () => {
    vi.stubEnv("GITHUB_SERVER_URL", "https://ghe.example.com:8443");
    const { gitAuth } = await loadReadyGitAuth();
    await gitAuth.$git("fetch", ["origin"], { token: "tok", cwd: "/work/repo" });
    const args = (spawnMock.mock.calls[0]?.[0] as { args: string[] } | undefined)?.args ?? [];
    expect(args).toContain("http.https://ghe.example.com:8443/.sslVerify=true");

    spawnMock.mockClear();
    await gitAuth.$git("fetch", ["origin"], {
      token: "tok",
      cwd: "/work/repo",
      allowedHost: "Other.Example.com",
    });
    const named = (spawnMock.mock.calls[0]?.[0] as { args: string[] } | undefined)?.args ?? [];
    expect(named).toContain("http.https://other.example.com/.sslVerify=true");
  });

  it("keeps git verifying TLS for the host when the repository config turns it off for that host", async () => {
    vi.stubEnv("GITHUB_SERVER_URL", "https://github.com");
    const { gitAuth } = await loadReadyGitAuth();
    const fsReal = process.getBuiltinModule("node:fs");
    const { execFileSync } = process.getBuiltinModule("node:child_process");
    const repo = fsReal.mkdtempSync(join(tmpdir(), "gitauth-ssl-"));
    try {
      execFileSync("git", ["init", "-q", repo]);
      fsReal.appendFileSync(
        join(repo, ".git", "config"),
        '[http "https://github.com/"]\n\tsslVerify = false\n',
      );
      await gitAuth.$git("fetch", ["origin"], { token: "tok", cwd: repo });
      const args = (spawnMock.mock.calls[0]?.[0] as { args: string[] } | undefined)?.args ?? [];
      const pins = args.slice(0, args.indexOf("fetch"));
      const verdict = execFileSync(
        "git",
        [...pins, "config", "--get-urlmatch", "http.sslVerify", "https://github.com/o/r"],
        { cwd: repo, encoding: "utf8", env: { PATH: process.env.PATH ?? "", HOME: repo } },
      ).trim();
      expect(verdict).toBe("true");
    } finally {
      fsReal.rmSync(repo, { recursive: true, force: true });
    }
  });

  it("passes proxy and CA settings from the environment through, but nothing else", async () => {
    vi.stubEnv("HTTPS_PROXY", "http://proxy.corp.example:3128");
    vi.stubEnv("no_proxy", "localhost,.corp.example");
    vi.stubEnv("GIT_SSL_CAINFO", "/etc/ssl/corp-ca.pem");
    vi.stubEnv("SSL_CERT_FILE", "/etc/ssl/certs/all.pem");
    vi.stubEnv("GIT_SSL_NO_VERIFY", "1");
    vi.stubEnv("GIT_EXEC_PATH", "/tmp/evil");
    try {
      const { gitAuth } = await loadReadyGitAuth();
      await gitAuth.$git("fetch", ["origin"], { token: "tok", cwd: "/work/repo" });
      const call = spawnMock.mock.calls[0]?.[0] as { env: Record<string, string> } | undefined;
      const env = call?.env ?? {};
      expect(env).toMatchObject({
        HTTPS_PROXY: "http://proxy.corp.example:3128",
        no_proxy: "localhost,.corp.example",
        GIT_SSL_CAINFO: "/etc/ssl/corp-ca.pem",
        SSL_CERT_FILE: "/etc/ssl/certs/all.pem",
      });
      // verification stays on and git's own paths stay fixed
      expect(env.GIT_SSL_NO_VERIFY).toBeUndefined();
      expect(env.GIT_EXEC_PATH).toBeUndefined();
      expect(env.HTTP_PROXY).toBeUndefined();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("switches off each hook the repository config declares, unless hooks were asked for", async () => {
    const { gitAuth } = await loadReadyGitAuth();
    execFileSyncMock.mockImplementation((_cmd: string, args: string[]) =>
      args.includes("--get-regexp") ? "hook.planted.command\0hook.planted.event\0" : "",
    );
    await gitAuth.$git("fetch", ["origin"], { token: "tok", cwd: "/work/repo" });
    await gitAuth.$git("fetch", ["origin"], {
      token: "tok",
      cwd: "/work/repo",
      disableHooks: false,
    });
    const [off, on] = spawnMock.mock.calls.map(
      (call) => (call[0] as { env: Record<string, string> }).env,
    );
    expect(off).toMatchObject({
      GIT_CONFIG_COUNT: "1",
      GIT_CONFIG_KEY_0: "hook.planted.enabled",
      GIT_CONFIG_VALUE_0: "false",
    });
    expect(on?.GIT_CONFIG_COUNT).toBe("0");
  });

  it("never recurses into submodules, whose own config it has not read", async () => {
    const { gitAuth } = await loadReadyGitAuth();
    await gitAuth.$git("fetch", ["origin"], { token: "tok", cwd: "/work/repo" });
    await gitAuth.$git("push", ["origin", "main"], {
      token: "tok",
      cwd: "/work/repo",
      disableHooks: false,
    });
    for (const call of spawnMock.mock.calls) {
      const { args } = call[0] as { args: string[] };
      const at = args.findIndex((arg) => arg === "fetch" || arg === "push");
      expect(args[at + 1]).toBe("--no-recurse-submodules");
    }
  });

  it("bounds the read of the repository's remotes, which is synchronous", async () => {
    const { gitAuth } = await loadReadyGitAuth();
    await gitAuth.$git("fetch", ["origin"], { token: "tok", cwd: "/work/repo" });
    const read = execFileSyncMock.mock.calls.find((call) =>
      (call[1] as string[]).includes("--get-regexp"),
    );
    expect((read?.[2] as { timeout?: number } | undefined)?.timeout).toBe(10_000);
  });

  it("pins the proxy and CA keys a repository config could set, restating the trusted values", async () => {
    vi.stubEnv("HTTPS_PROXY", "http://upper.corp.example:3128");
    vi.stubEnv("https_proxy", "http://lower.corp.example:3128");
    const { gitAuth } = await loadReadyGitAuth();
    execFileSyncMock.mockImplementation((_cmd: string, args: string[]) => {
      if (!args.includes("--get-regexp")) return "";
      // what `git config -z --name-only --get-regexp` prints: NUL-terminated key names
      return "remote.origin.url\0remote.Up.Stream.pushurl\0remote.origin.proxy\0";
    });
    await gitAuth.$git("fetch", ["origin"], { token: "tok", cwd: "/work/repo" });
    const args = (spawnMock.mock.calls[0]?.[0] as { args: string[] } | undefined)?.args ?? [];
    // the environment's proxy, lower case first as git reads it, so the pin changes nothing
    expect(args).toContain("http.proxy=http://lower.corp.example:3128");
    // a remote's own proxy beats http.proxy, so each configured remote is pinned too
    expect(args).toContain("remote.origin.proxy=http://lower.corp.example:3128");
    expect(args).toContain("remote.Up.Stream.proxy=http://lower.corp.example:3128");
    expect(args).toContain("remote.origin.proxyAuthMethod=anyauth");
    expect(
      args.filter((a) => a === "remote.origin.proxy=http://lower.corp.example:3128"),
    ).toHaveLength(1);
    for (const pin of [
      "http.sslCAInfo=:(optional)",
      "http.sslCAPath=:(optional)",
      "http.proxySSLCAInfo=",
    ])
      expect(args).toContain(pin);
    expect(args.indexOf("http.proxy=http://lower.corp.example:3128")).toBeLessThan(
      args.indexOf("fetch"),
    );
  });

  it("lets the caller's gitConfig win over the pins, for the remotes as well", async () => {
    const { gitAuth } = await loadReadyGitAuth();
    execFileSyncMock.mockImplementation((_cmd: string, args: string[]) =>
      args.includes("--get-regexp") ? "remote.origin.url\0" : "",
    );
    await gitAuth.$git("fetch", ["origin"], {
      token: "tok",
      cwd: "/work/repo",
      gitConfig: {
        "http.proxy": "http://proxy.corp.example:3128",
        "http.sslCAInfo": "/etc/ca.pem",
      },
    });
    const args = (spawnMock.mock.calls[0]?.[0] as { args: string[] } | undefined)?.args ?? [];
    expect(args).toContain("remote.origin.proxy=http://proxy.corp.example:3128");
    expect(args.indexOf("http.sslCAInfo=/etc/ca.pem")).toBeGreaterThan(
      args.indexOf("http.sslCAInfo=:(optional)"),
    );
  });

  it("refuses, before registering a code, when the remotes cannot be read or a name cannot be pinned", async () => {
    const { gitAuth, authServer } = await loadReadyGitAuth();
    execFileSyncMock.mockImplementation((_cmd: string, args: string[]) => {
      if (args.includes("--get-regexp"))
        throw Object.assign(new Error("fatal: bad config"), { status: 128 });
      return "";
    });
    await expect(
      gitAuth.$git("fetch", ["origin"], { token: "tok", cwd: "/work/repo" }),
    ).rejects.toThrow(/could not read the repository's remotes/);
    execFileSyncMock.mockImplementation((_cmd: string, args: string[]) =>
      args.includes("--get-regexp") ? "remote.a=b.url\0" : "",
    );
    await expect(
      gitAuth.$git("fetch", ["origin"], { token: "tok", cwd: "/work/repo" }),
    ).rejects.toThrow(/cannot be pinned safely/);
    expect(authServer.register).not.toHaveBeenCalled();
    // exit 1 is "no remote configured", not a failure
    execFileSyncMock.mockImplementation((_cmd: string, args: string[]) => {
      if (args.includes("--get-regexp")) throw Object.assign(new Error(""), { status: 1 });
      return "";
    });
    await expect(
      gitAuth.$git("fetch", ["origin"], { token: "tok", cwd: "/work/repo" }),
    ).resolves.toBeDefined();
  });

  describe("repository-local network keys git would rank above the pins", () => {
    async function runWithKeys(keys: string[], allowedHost?: string) {
      const { gitAuth, authServer } = await loadReadyGitAuth();
      execFileSyncMock.mockImplementation((_cmd: string, args: string[]) =>
        args.includes("--get-regexp") ? keys.map((k) => `${k}\0`).join("") : "",
      );
      const run = gitAuth.$git("fetch", ["origin"], {
        token: "tok",
        cwd: "/work/repo",
        ...(allowedHost === undefined ? {} : { allowedHost }),
      });
      return { run, authServer };
    }

    it.each([
      ["a proxy scoped to a longer path on the host", "http.https://github.com/o/r.proxy"],
      ["a CA file scoped to the host", "http.https://github.com/.sslcainfo"],
      [
        "a CA file scoped to the host, with its default port",
        "http.https://github.com:443/.sslcapath",
      ],
      ["a scope that names a user", "http.https://user@github.com/o/r.proxyauthmethod"],
      ["a wildcard host that covers it", "http.https://*.com/.proxysslcainfo"],
      [
        "a scoped sslVerify, which a longer scope would win with",
        "http.https://github.com/o/r.sslverify",
      ],
      ["a scoped client certificate", "http.https://github.com/.sslcert"],
      ["a scoped address override", "http.https://github.com/.curloptresolve"],
      ["a scope git cannot match against a URL", "http.github.com.proxy"],
      ["an unscoped client key the pins do not restate", "http.sslkey"],
      ["an unscoped TLS backend", "http.sslbackend"],
    ])("refuses %s, before registering a code", async (_why, key) => {
      const { run, authServer } = await runWithKeys([key]);
      await expect(run).rejects.toThrow(/refusing to send the token/);
      await expect(run).rejects.toThrow(key);
      expect(authServer.register).not.toHaveBeenCalled();
      expect(spawnMock).not.toHaveBeenCalled();
    });

    it("applies the host it is allowed to send the token to, not github.com", async () => {
      const { run } = await runWithKeys(
        ["http.https://ghe.example.com/o/r.proxy"],
        "GHE.example.com:8443",
      );
      await expect(run).rejects.toThrow(/ghe\.example\.com/);
    });

    it.each([
      ["a proxy scoped to another host", "http.https://other.example.com/.proxy"],
      ["a scope on another scheme", "http.http://github.com/.proxy"],
      ["a wildcard that does not cover the host", "http.https://*.example.org/.sslcainfo"],
      ["an unscoped proxy, which the pins restate", "http.proxy"],
      ["an unscoped CA file, which the pins restate", "http.sslcainfo"],
      ["an unscoped sslVerify, which the pin restates", "http.sslverify"],
    ])("allows %s", async (_why, key) => {
      const { run } = await runWithKeys([key]);
      await expect(run).resolves.toBeDefined();
      expect(spawnMock).toHaveBeenCalledTimes(1);
    });

    it("still pins the remotes it finds next to the http keys", async () => {
      const { run } = await runWithKeys(["remote.origin.url", "http.proxy"]);
      await run;
      const args = (spawnMock.mock.calls[0]?.[0] as { args: string[] } | undefined)?.args ?? [];
      expect(args).toContain("remote.origin.proxy=");
    });
  });

  it("passes the accepted gitConfig keys as -c flags and refuses anything else", async () => {
    const { gitAuth, authServer } = await loadReadyGitAuth();
    await gitAuth.$git("fetch", ["origin"], {
      token: "tok",
      cwd: "/work/repo",
      gitConfig: {
        "http.proxy": "http://proxy.corp.example:3128",
        "http.sslCAInfo": "/etc/ca.pem",
      },
    });
    const call = spawnMock.mock.calls[0]?.[0] as { args: string[] } | undefined;
    const args = call?.args ?? [];
    const at = args.indexOf("http.proxy=http://proxy.corp.example:3128");
    expect(args[at - 1]).toBe("-c");
    expect(args).toContain("http.sslCAInfo=/etc/ca.pem");
    // before the subcommand, so nothing the caller passes can be read as one
    expect(at).toBeLessThan(args.indexOf("fetch"));
    expect(args).toContain("http.sslVerify=true");

    for (const gitConfig of [
      { "core.sshCommand": "evil" },
      { "http.sslVerify": "false" },
      { "url.http://evil/.insteadOf": "https://github.com/" },
      { "http.proxy": "http://p\nhttp.sslVerify=false" },
    ] as unknown as Record<string, string>[]) {
      vi.mocked(authServer.register).mockClear();
      await expect(
        gitAuth.$git("fetch", ["origin"], { token: "tok", cwd: "/work/repo", gitConfig }),
      ).rejects.toThrow(/gitConfig/);
      // rejected before a code was registered or a script written
      expect(authServer.register).not.toHaveBeenCalled();
    }
  });

  it("revokes the code and deletes the askpass script even on success", async () => {
    const { gitAuth, authServer } = await loadReadyGitAuth();
    await gitAuth.$git("fetch", ["origin"], { token: "tok" });

    expect(authServer.revoke).toHaveBeenCalledWith("code-1234");
    expect(unlinkSyncMock).toHaveBeenCalledWith("/tmp/askpass-test.js");
  });

  it("revokes the code when spawn rejects, and swallows unlink failures", async () => {
    const { gitAuth, authServer } = await loadReadyGitAuth();
    spawnMock.mockRejectedValueOnce(new Error("spawn blew up"));
    unlinkSyncMock.mockImplementationOnce(() => {
      throw new Error("already gone");
    });

    await expect(gitAuth.$git("fetch", ["origin"], { token: "tok" })).rejects.toThrow(
      "spawn blew up",
    );
    expect(authServer.revoke).toHaveBeenCalledWith("code-1234");
  });

  it("treats askpass-compromised stderr as a fatal auth failure", async () => {
    const { gitAuth } = await loadReadyGitAuth();
    spawnMock.mockResolvedValueOnce(
      okSpawnResult({ stderr: "askpass-compromised\n", exitCode: 0 }),
    );
    await expect(gitAuth.$git("push", ["origin", "x"], { token: "tok" })).rejects.toThrow(
      /askpass code was replayed after revoke/,
    );
  });

  it("surfaces stderr and stdout detail on non-zero exit", async () => {
    const { gitAuth } = await loadReadyGitAuth();
    spawnMock.mockResolvedValueOnce(
      okSpawnResult({ exitCode: 128, stderr: "fatal: not a repo", stdout: "smart-proto detail" }),
    );
    await expect(gitAuth.$git("fetch", ["origin"], { token: "tok" })).rejects.toThrow(
      "git fetch failed (exit 128): fatal: not a repo\n--- stdout ---\nsmart-proto detail",
    );
  });

  it("defuses a runner command in the git output it reports (a file name after a tab, a NEL)", async () => {
    const { gitAuth } = await loadReadyGitAuth();
    spawnMock.mockResolvedValueOnce(
      okSpawnResult({
        exitCode: 1,
        stderr: "error: would overwrite\n\t::add-mask::x\n\u0085::stop-commands::t",
        stdout: "",
      }),
    );
    const error = await gitAuth
      .$git("fetch", ["origin"], { token: "tok" })
      .catch((e: Error) => e.message);
    expect(String(error)).toContain("add-mask::x");
    for (const line of String(error).split("\n"))
      expect(line.replace(/^[\s\u0085]*/u, "")).not.toMatch(/^::/);
  });

  it("falls back to stdout-only detail, then to (no output)", async () => {
    const { gitAuth } = await loadReadyGitAuth();
    spawnMock.mockResolvedValueOnce(okSpawnResult({ exitCode: 1, stderr: "", stdout: "only out" }));
    await expect(gitAuth.$git("fetch", ["origin"], { token: "tok" })).rejects.toThrow(
      "git fetch failed (exit 1): only out",
    );

    spawnMock.mockResolvedValueOnce(okSpawnResult({ exitCode: 1, stderr: "", stdout: "" }));
    await expect(gitAuth.$git("fetch", ["origin"], { token: "tok" })).rejects.toThrow(
      "git fetch failed (exit 1): (no output)",
    );
  });
});

describe("safe.directory is the repository root", () => {
  let base: string;

  beforeEach(() => {
    // the root is a real path, so the walk needs the real realpath, not the pinning tests' stub
    // (`node:fs` is mocked in this file; the built-in module is not)
    const realpath = process.getBuiltinModule("node:fs").realpathSync;
    base = realpath(mkdtempSync(join(tmpdir(), "gitauth-root-")));
    realpathSyncMock.mockImplementation((p: string) => realpath(p));
  });

  afterEach(() => {
    rmSync(base, { recursive: true, force: true });
  });

  /** the `safe.directory` value `$git` passes when it runs in `cwd`. */
  async function safeDirectoryFor(cwd: string): Promise<string | undefined> {
    const { gitAuth } = await loadReadyGitAuth();
    spawnMock.mockClear();
    await gitAuth.$git("fetch", ["origin"], { token: "tok", cwd });
    const params = spawnMock.mock.calls[0]?.[0] as { args: string[] } | undefined;
    const args = params?.args ?? [];
    return args.find((a) => a.startsWith("safe.directory="))?.slice("safe.directory=".length);
  }

  it("returns the directory itself when it is the repository root", async () => {
    mkdirSync(join(base, ".git"));
    expect(await safeDirectoryFor(base)).toBe(base);
  });

  it("walks up from a monorepo subdirectory to the root", async () => {
    mkdirSync(join(base, ".git"));
    const sub = join(base, "packages", "web");
    mkdirSync(sub, { recursive: true });
    expect(await safeDirectoryFor(sub)).toBe(base);
  });

  it("accepts a .git file, as in a worktree or submodule", async () => {
    writeFileSync(join(base, ".git"), "gitdir: /elsewhere/.git/worktrees/x\n");
    const sub = join(base, "deep", "er");
    mkdirSync(sub, { recursive: true });
    expect(await safeDirectoryFor(sub)).toBe(base);
  });

  it("stops at the nearest repository when repositories are nested", async () => {
    mkdirSync(join(base, ".git"));
    const inner = join(base, "vendor", "lib");
    mkdirSync(join(inner, ".git"), { recursive: true });
    expect(await safeDirectoryFor(join(inner, "src"))).toBe(inner);
  });

  it("falls back to the working directory outside a repository", async () => {
    // no .git on the way up to the filesystem root, and the path need not exist
    expect(await safeDirectoryFor("/work/not/a/repo")).toBe("/work/not/a/repo");
  });

  it("$git passes the root, not the subdirectory, and keeps running in the subdirectory", async () => {
    const { gitAuth } = await loadReadyGitAuth();
    mkdirSync(join(base, ".git"));
    const sub = join(base, "services", "api");
    mkdirSync(sub, { recursive: true });

    await gitAuth.$git("fetch", ["origin"], { token: "tok", cwd: sub });

    const spawnParams = spawnMock.mock.calls[0]?.[0] as { args: string[]; cwd: string };
    expect(spawnParams.cwd).toBe(sub);
    expect(spawnParams.args).toContain(`safe.directory=${base}`);
    expect(spawnParams.args).not.toContain(`safe.directory=${sub}`);
  });

  it("the shallow check in $gitFetchWithDeepen uses the root too", async () => {
    const { gitAuth } = await loadReadyGitAuth();
    mkdirSync(join(base, ".git"));
    const sub = join(base, "services", "api");
    mkdirSync(sub, { recursive: true });
    const oid = "c".repeat(40);
    spawnMock.mockResolvedValueOnce(
      okSpawnResult({ exitCode: 1, stderr: `fatal: Could not read ${oid}` }),
    );
    shellMock.mockResolvedValueOnce("false\n");

    await expect(
      gitAuth.$gitFetchWithDeepen(["origin"], { token: "tok", cwd: sub }),
    ).rejects.toThrow(/Could not read/);
    expect(shellMock).toHaveBeenCalledWith(
      "/usr/libexec/git-core/git",
      ["-c", `safe.directory=${base}`, "rev-parse", "--is-shallow-repository"],
      expect.objectContaining({ cwd: sub }),
    );
  });
});

describe("$gitFetchWithDeepen", () => {
  it("passes through on first-attempt success", async () => {
    const { gitAuth } = await loadReadyGitAuth();
    const result = await gitAuth.$gitFetchWithDeepen(["origin", "main"], { token: "tok" });
    expect(result.stdout).toBe("ok");
    expect(spawnMock).toHaveBeenCalledTimes(1);
    expect(shellMock).not.toHaveBeenCalled();
  });

  it("rethrows non-shallow-unreachable errors unchanged", async () => {
    const { gitAuth } = await loadReadyGitAuth();
    spawnMock.mockResolvedValueOnce(okSpawnResult({ exitCode: 1, stderr: "permission denied" }));
    await expect(gitAuth.$gitFetchWithDeepen(["origin", "main"], { token: "tok" })).rejects.toThrow(
      /permission denied/,
    );
    expect(spawnMock).toHaveBeenCalledTimes(1);
  });

  it("stringifies non-Error rejections when checking for shallow-unreachable", async () => {
    const { gitAuth } = await loadReadyGitAuth();
    spawnMock.mockRejectedValueOnce("raw string failure");
    await expect(gitAuth.$gitFetchWithDeepen(["origin"], { token: "tok" })).rejects.toBe(
      "raw string failure",
    );
    expect(spawnMock).toHaveBeenCalledTimes(1);
  });

  it("rethrows shallow-unreachable errors when the repo is not shallow", async () => {
    const { gitAuth } = await loadReadyGitAuth();
    const oid = "a".repeat(40);
    spawnMock.mockResolvedValueOnce(
      okSpawnResult({ exitCode: 1, stderr: `fatal: Could not read ${oid}` }),
    );
    shellMock.mockResolvedValueOnce("false\n");

    await expect(gitAuth.$gitFetchWithDeepen(["origin", "main"], { token: "tok" })).rejects.toThrow(
      /Could not read/,
    );
    // the pinned binary, in the fetch's directory, with the user config switched off
    expect(shellMock).toHaveBeenCalledWith(
      "/usr/libexec/git-core/git",
      ["-c", expect.stringMatching(/^safe\.directory=\//), "rev-parse", "--is-shallow-repository"],
      expect.objectContaining({
        log: false,
        cwd: process.cwd(),
        env: expect.objectContaining({ GIT_CONFIG_NOSYSTEM: "1" }),
      }),
    );
    expect(spawnMock).toHaveBeenCalledTimes(1);
  });

  it("retries once with --deepen and strips caller --depth on shallow repos", async () => {
    const { gitAuth } = await loadReadyGitAuth();
    const oid = "b".repeat(64);
    spawnMock
      .mockResolvedValueOnce(okSpawnResult({ exitCode: 1, stderr: `Could not read ${oid}` }))
      .mockResolvedValueOnce(okSpawnResult({ stdout: "deepened" }));
    shellMock.mockResolvedValueOnce("true\n");

    const result = await gitAuth.$gitFetchWithDeepen(
      ["--depth=50", "origin", "main"],
      { token: "tok" },
      "checkout fetch",
    );

    expect(result.stdout).toBe("deepened");
    const retryParams = spawnMock.mock.calls[1]?.[0] as { args: string[] };
    expect(retryParams.args).toContain("--deepen=1000");
    expect(retryParams.args).not.toContain("--depth=50");
  });

  it("also recovers from the 'remote did not send all necessary objects' wording", async () => {
    const { gitAuth } = await loadReadyGitAuth();
    spawnMock
      .mockResolvedValueOnce(
        okSpawnResult({ exitCode: 1, stderr: "remote did not send all necessary objects" }),
      )
      .mockResolvedValueOnce(okSpawnResult({ stdout: "deepened" }));
    shellMock.mockResolvedValueOnce("true");

    const result = await gitAuth.$gitFetchWithDeepen(["origin", "main"], { token: "tok" });
    expect(result.stdout).toBe("deepened");
    expect(spawnMock).toHaveBeenCalledTimes(2);
  });
});
