// The command's environment through the real `sudo unshare` launch: it reaches the command
// intact, and no process on the machine has it in its command line while the command runs.
// runner.envChannel.test.ts covers the stream and its reader without privilege; this is the chain
// around it (sudo, env, unshare, the setup shell, setpriv) as a hosted runner starts it.
//
// It needs passwordless `sudo` with `unshare`, `setpriv` and `mount` in root-owned directories.
// Without them it is skipped, and only then.
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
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
  if (!["bash", "mount", "umount", "env", "timeout"].every((name) => findTrustedBinary(name))) {
    return false;
  }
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

let base: string;
let repo: string;
let temp: string;

beforeEach(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), "sbx-envns-")));
  repo = join(base, "work", "repo");
  temp = join(base, "work", "_temp");
  mkdirSync(join(repo, ".git"), { recursive: true });
  mkdirSync(temp, { recursive: true });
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

async function load() {
  vi.resetModules();
  const { setSandboxHost } = await import("./host.ts");
  setSandboxHost({
    label: "test-host",
    tempDir: () => process.env.TEST_HOST_TEMP_DIR || undefined,
    credentialEnv: { names: [], pointers: [] },
  });
  const network = await import("./network.ts");
  network.configureShellNetwork({ mode: "open", hosts: [] });
  const shell = await import("./runner.ts");
  expect(shell.getSandboxMethod()).toBe("sudo-unshare");
  return shell;
}

// made at run time: a fixed string would also be in the command line of whatever ran this file
const SECRET = `ns-secret-${randomUUID()}`;
const SECRET_NAME = `NS_${randomUUID().replaceAll("-", "_")}`;

/** the pids of this process's descendants: the launch (`sudo`, `env`, `unshare`, the shells, the command). */
function descendants(root: number): number[] {
  const parentOf = new Map<number, number>();
  for (const entry of readdirSync("/proc")) {
    if (!/^\d+$/.test(entry)) continue;
    try {
      // `pid (comm) state ppid ...`: comm may hold spaces and parentheses, so read after its last ")"
      const stat = readFileSync(`/proc/${entry}/stat`, "utf8");
      parentOf.set(Number(entry), Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1]));
    } catch {
      // gone, or not ours to read
    }
  }
  const found: number[] = [];
  const queue = [root];
  while (queue.length > 0) {
    const pid = queue.shift() as number;
    for (const [child, parent] of parentOf) {
      if (parent === pid) {
        found.push(child);
        queue.push(child);
      }
    }
  }
  return found;
}

/** the command lines of this run's own launch that hold `needle`, with the process's name. */
function launchCommandLinesWith(needle: string): string[] {
  const found: string[] = [];
  for (const pid of descendants(process.pid)) {
    try {
      const line = readFileSync(`/proc/${pid}/cmdline`, "utf8");
      if (line.includes(needle)) found.push(`${pid}: ${line.replaceAll("\0", " ").slice(0, 80)}`);
    } catch {
      // gone, or not ours to read
    }
  }
  return found;
}

/** is a process of this launch running `sleep`? (the sandboxed command, once the launch is up) */
function sleepRunning(): boolean {
  return descendants(process.pid).some((pid) => {
    try {
      return readFileSync(`/proc/${pid}/cmdline`, "utf8").startsWith("sleep\0");
    } catch {
      return false;
    }
  });
}

describe.skipIf(!available)("the command's environment through a real sudo unshare launch", () => {
  it("reaches the command intact, awkward values included", async () => {
    const shell = await load();
    const result = await shell.runSandboxed({
      command: `printf '[%s]' "$API_KEY" "$MULTI" "$LD_LIBRARY_PATH" "$QUOTED"; echo; [ -z "$__sbx_env_entry" ] && echo reader-gone`,
      env: {
        PATH: process.env.PATH,
        API_KEY: SECRET,
        MULTI: "one\ntwo\n",
        LD_LIBRARY_PATH: "/work/repo/lib",
        QUOTED: `it's "q" $(id) \`x\``,
      },
      cwd: repo,
      timeout: 30_000,
    });
    expect(result.spawnError).toBeUndefined();
    expect(result.output).toContain(
      `[${SECRET}][one\ntwo\n][/work/repo/lib][it's "q" $(id) \`x\`]`,
    );
    expect(result.output).toContain("reader-gone");
    expect(result.exitCode).toBe(0);
  });

  it("is in no command line on the machine while the command runs", async () => {
    const shell = await load();
    const running = shell.runSandboxed({
      command: "sleep 3",
      env: {
        PATH: process.env.PATH,
        [SECRET_NAME]: SECRET,
        LD_PRELOAD: `/nonexistent/${SECRET}.so`,
      },
      cwd: repo,
      timeout: 30_000,
    });
    // the launch is up once the sandboxed `sleep` is among its processes
    await vi.waitFor(() => expect(sleepRunning()).toBe(true), { timeout: 20_000, interval: 50 });
    expect(launchCommandLinesWith(SECRET)).toEqual([]);
    expect(launchCommandLinesWith(SECRET_NAME)).toEqual([]);
    await running;
  });

  it("leaves the command's own input readable on stdin, and no input as an empty stdin", async () => {
    const shell = await load();
    const withInput = await shell.runSandboxed({
      command: "cat",
      env: { PATH: process.env.PATH, API_KEY: SECRET },
      cwd: repo,
      timeout: 30_000,
      input: new TextEncoder().encode("plan\n"),
    });
    expect(withInput.output).toBe("plan\n");
    const without = await shell.runSandboxed({
      command: "cat",
      env: { PATH: process.env.PATH, API_KEY: SECRET },
      cwd: repo,
      timeout: 30_000,
    });
    expect(without.output).toBe("");
    expect(without.exitCode).toBe(0);
  });

  it("runs a background command with its environment, none of it in a command line", async () => {
    const shell = await load();
    const out = join(temp, "bg-env.txt");
    const started = await shell.startBackground({
      command: `printf '%s' "$API_KEY" > '${out}'; sleep 2`,
      env: { PATH: process.env.PATH, API_KEY: SECRET },
      cwd: repo,
    });
    await vi.waitFor(() => expect(readFileSync(out, "utf8")).toBe(SECRET), { timeout: 20_000 });
    expect(launchCommandLinesWith(SECRET)).toEqual([]);
    await shell.killBackground(started.pid);
  });
});
