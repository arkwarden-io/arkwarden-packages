// The seal against a real mount namespace. Every other test of the sandbox reads the
// script it builds or mocks `spawn`; this one runs it with `sudo unshare`, the way a
// GitHub-hosted runner does, and checks what the sandboxed command can and cannot write:
// `.git`, a file the host seals (its write policy) and the runner's home, by a relative path and by an
// absolute one, from the repository root, from a subdirectory and from the run's temp dir.
//
// It needs passwordless `sudo` with `unshare`, `setpriv` and `mount` in root-owned
// directories (a hosted runner has them). Without them it is skipped, unless
// SANDBOX_REAL_REQUIRED=1 (ci.yml's `check` job), where that is a failure.
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { findTrustedBinary } from "./trustedBinary.ts";

/** can this machine start the real sandbox: `sudo -n unshare` with the privilege drop? */
function realSandboxAvailable(): boolean {
  const [sudo, unshare, setpriv] = ["sudo", "unshare", "setpriv"].map((name) =>
    findTrustedBinary(name),
  );
  if (!sudo || !unshare || !setpriv) return false;
  if (!["bash", "mount", "umount", "env"].every((name) => findTrustedBinary(name))) return false;
  const { uid, gid } = userInfo();
  try {
    const probe = spawnSync(
      sudo,
      [
        "-n",
        unshare,
        "--pid",
        "--fork",
        "--mount-proc",
        setpriv,
        `--reuid=${uid}`,
        `--regid=${gid}`,
        "--clear-groups",
        "--no-new-privs",
        "--",
        "true",
      ],
      { timeout: 10_000, stdio: "ignore", env: {} },
    );
    return probe.status === 0;
  } catch {
    return false;
  }
}

const available = realSandboxAvailable();
const required = process.env.SANDBOX_REAL_REQUIRED === "1";
if (!available && !required) {
  console.warn("skipping the real sandbox tests: `sudo -n unshare` cannot start here");
}
// the runner's own tool cache, read before any test stubs the environment
const runnerToolCache = process.env.RUNNER_TOOL_CACHE;
const sshAgent = findTrustedBinary("ssh-agent");
const sshAdd = findTrustedBinary("ssh-add");

/** an agent as an earlier workflow step leaves it: its own default socket, still running. */
function startSshAgent(home: string): { socket: string; pid: number } {
  const started = spawnSync(sshAgent as string, ["-s"], {
    env: { HOME: home },
    encoding: "utf8",
    timeout: 10_000,
  });
  const socket = /SSH_AUTH_SOCK=([^;]+);/.exec(started.stdout)?.[1];
  const pid = Number(/SSH_AGENT_PID=(\d+);/.exec(started.stdout)?.[1]);
  if (!socket || !pid) throw new Error(`ssh-agent did not start: ${started.stderr}`);
  return { socket, pid };
}

/** `ssh-add -l` outside the sandbox: 1 is an agent with no keys, 2 is no agent to talk to. */
function sshAddStatus(socket: string): number | null {
  return spawnSync(sshAdd as string, ["-l"], {
    env: { SSH_AUTH_SOCK: socket },
    stdio: "ignore",
    timeout: 10_000,
  }).status;
}

let base: string;
let repo: string;
let temp: string;
let policy: string;

beforeEach(() => {
  // the runner's home, with the checkout and the run's temp dir under it as on a hosted runner
  base = realpathSync(mkdtempSync(join(tmpdir(), "sbx-ns-")));
  repo = join(base, "work", "repo");
  temp = join(base, "work", "_temp");
  mkdirSync(join(repo, ".git", "hooks"), { recursive: true });
  mkdirSync(join(repo, "sub"), { recursive: true });
  mkdirSync(temp, { recursive: true });
  writeFileSync(join(repo, ".git", "config"), "[core]\n");
  policy = join(temp, "host-write-policy.json");
  writeFileSync(policy, '{"allow":[]}\n');
  vi.stubEnv("CI", "true");
  vi.stubEnv("HOME", base);
  vi.stubEnv("GITHUB_WORKSPACE", repo);
  vi.stubEnv("TEST_HOST_TEMP_DIR", temp);
  vi.stubEnv("RUNNER_TEMP", temp);
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(base, { recursive: true, force: true });
});

async function runInSandbox(command: string, cwd: string): Promise<string> {
  vi.resetModules();
  const { setSandboxHost } = await import("./host.ts");
  // the host seals its write policy, as a harness's assets are sealed
  setSandboxHost({
    label: "test-host",
    tempDir: () => process.env.TEST_HOST_TEMP_DIR || undefined,
    sealedPaths: () => [policy],
    credentialEnv: { names: [], pointers: [] },
  });
  const network = await import("./network.ts");
  network.configureShellNetwork({ mode: "open", hosts: [] });
  const shell = await import("./runner.ts");
  expect(shell.getSandboxMethod()).not.toBe("none");
  const result = await shell.runSandboxed({
    command,
    env: (await import("./shellEnv.ts")).shellEnv("restricted"),
    cwd,
    timeout: 30_000,
  });
  expect(result.spawnError).toBeUndefined();
  return result.output;
}

describe.skipIf(!available && !required)("the seal in a real mount namespace", () => {
  it("can start the real sandbox where this run requires it", () => {
    expect(available, "`sudo -n unshare` with the privilege drop").toBe(true);
  });

  it("keeps the runner tool cache readable and refuses every write to it", async () => {
    // a hosted runner's own cache; elsewhere a stand-in the sandboxed command could write
    if (required) expect(runnerToolCache).toBeTruthy();
    const standIn = runnerToolCache ? undefined : mkdtempSync(join(tmpdir(), "sbx-cache-"));
    const cache = (runnerToolCache ?? standIn) as string;
    const probe = mkdtempSync(join(cache, "sbx-probe-"));
    try {
      vi.stubEnv("RUNNER_TOOL_CACHE", cache);
      const tool = join(probe, "tool");
      writeFileSync(tool, "original\n");
      const out = await runInSandbox(
        `cat '${tool}'; echo "read=$?"; ` +
          `echo planted >> '${tool}'; echo "append=$?"; ` +
          `echo planted > '${probe}/new'; echo "create=$?"; ` +
          `echo planted > '${cache}/sbx-planted-${process.pid}'; echo "root=$?"`,
        repo,
      );
      expect(out).toContain("original");
      expect(out).toMatch(/read=0/);
      for (const key of ["append", "create", "root"]) {
        expect(out, key).toMatch(new RegExp(`${key}=[1-9]`));
      }
      expect(readFileSync(tool, "utf8")).toBe("original\n");
      expect(existsSync(join(probe, "new"))).toBe(false);
      expect(existsSync(join(cache, `sbx-planted-${process.pid}`))).toBe(false);
    } finally {
      rmSync(join(cache, `sbx-planted-${process.pid}`), { force: true });
      rmSync(probe, { recursive: true, force: true });
      if (standIn) rmSync(standIn, { recursive: true, force: true });
    }
  });

  // named: the host still has SSH_AUTH_SOCK. unnamed: only the socket file is left to find.
  it.skipIf(!(sshAgent && sshAdd) && !required).each(["named", "unnamed"])(
    "leaves an earlier step's ssh-agent out of reach (%s)",
    async (kind) => {
      const agent = startSshAgent(base);
      try {
        expect(sshAddStatus(agent.socket)).toBe(1);
        vi.stubEnv("SSH_AUTH_SOCK", kind === "named" ? agent.socket : "");
        const out = await runInSandbox(
          `ssh-add -l; echo "inherited=$?"; ` +
            `SSH_AUTH_SOCK='${agent.socket}' ssh-add -l; echo "pointed=$?"`,
          repo,
        );
        expect(out).toMatch(/inherited=2/);
        expect(out).toMatch(/pointed=2/);
        // the cover is in the command's mount namespace only
        expect(sshAddStatus(agent.socket)).toBe(1);
      } finally {
        process.kill(agent.pid);
      }
    },
  );

  it("refuses a write to .git by a relative path and by an absolute one", async () => {
    const out = await runInSandbox(
      `echo planted > .git/x; echo "relative=$?"; ` +
        `echo planted > .git/hooks/pre-commit; echo "hook=$?"; ` +
        `echo planted >> .git/config; echo "config=$?"; ` +
        `echo planted > '${repo}/.git/y'; echo "absolute=$?"`,
      repo,
    );
    for (const key of ["relative", "hook", "config", "absolute"]) {
      expect(out, key).toMatch(new RegExp(`${key}=[1-9]`));
    }
    expect(existsSync(join(repo, ".git", "x"))).toBe(false);
    expect(existsSync(join(repo, ".git", "y"))).toBe(false);
    expect(existsSync(join(repo, ".git", "hooks", "pre-commit"))).toBe(false);
    expect(readFileSync(join(repo, ".git", "config"), "utf8")).toBe("[core]\n");
  });

  it("refuses it from a subdirectory too, through a relative path that climbs", async () => {
    const out = await runInSandbox(`echo planted > ../.git/z; echo "climb=$?"`, join(repo, "sub"));
    expect(out).toMatch(/climb=[1-9]/);
    expect(existsSync(join(repo, ".git", "z"))).toBe(false);
  });

  it("refuses a relative write to the host's write policy from the run's temp dir", async () => {
    const out = await runInSandbox(
      `echo planted >> host-write-policy.json; echo "policy=$?"`,
      temp,
    );
    expect(out).toMatch(/policy=[1-9]/);
    expect(readFileSync(policy, "utf8")).toBe('{"allow":[]}\n');
  });

  it("leaves the checkout and the temp dir writable, by both kinds of path", async () => {
    const out = await runInSandbox(
      `echo ok > ok.txt; echo "rel=$?"; echo ok > '${temp}/out.txt'; echo "abs=$?"`,
      repo,
    );
    expect(out).toMatch(/rel=0/);
    expect(out).toMatch(/abs=0/);
    expect(readFileSync(join(repo, "ok.txt"), "utf8")).toBe("ok\n");
    expect(readFileSync(join(temp, "out.txt"), "utf8")).toBe("ok\n");
  });

  it("gives the shell a home of its own and keeps the runner's home read-only", async () => {
    const out = await runInSandbox(
      `echo "home=$HOME"; ` +
        `echo planted > "$HOME/.gitconfig"; echo "own=$?"; ` +
        `echo planted > '${base}/.gitconfig'; echo "runner=$?"; ` +
        `mkdir '${base}/.local'; echo "mkdir=$?"`,
      repo,
    );
    expect(out).toContain(`home=${join(temp, "shell-home")}`);
    expect(out).toMatch(/own=0/);
    expect(readFileSync(join(temp, "shell-home", ".gitconfig"), "utf8")).toBe("planted\n");
    expect(out).toMatch(/runner=[1-9]/);
    expect(out).toMatch(/mkdir=[1-9]/);
    expect(existsSync(join(base, ".gitconfig"))).toBe(false);
    expect(existsSync(join(base, ".local"))).toBe(false);
  });
});
