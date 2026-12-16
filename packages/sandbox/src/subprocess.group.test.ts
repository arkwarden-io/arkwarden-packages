import { spawn as nodeSpawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  SpawnTimeoutError,
  spawn,
  terminateTrackedChildren,
  trackChild,
  untrackChild,
} from "./subprocess.ts";

/**
 * What outlives a killed child. The group kill exists for the processes a command starts and
 * leaves behind (a build daemon, a provider hook), and the ones that matter are those that
 * ignore the first SIGTERM: the leader exits on it, the call settles, and the SIGKILL that
 * bounds the rest is the only thing between them and the remainder of the job.
 */
const posix = process.platform !== "win32";
const node = process.execPath;
const env = { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "" };

/** A grandchild that ignores SIGTERM, records its pid, and keeps running. */
const STUBBORN = `process.on('SIGTERM',()=>{});require('fs').writeFileSync(process.argv[1],String(process.pid));setInterval(()=>{},1000)`;
/** The group leader: starts the grandchild in its own group, waits for its pid, announces itself. */
const LEADER = `
const {spawn}=require('child_process');const fs=require('fs');
const pidFile=process.argv[1];
spawn(process.execPath,['-e',${JSON.stringify(STUBBORN)},pidFile],{stdio:'ignore'}).unref();
const t=setInterval(()=>{if(fs.existsSync(pidFile)){console.log('ready');clearInterval(t);setInterval(()=>{},1000)}},20);
`;

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitUntil(predicate: () => boolean, ms: number): Promise<boolean> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await new Promise((r) => setTimeout(r, 25));
  }
  return predicate();
}

let dir: string;
const strays: number[] = [];
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "group-test-"));
});
afterEach(() => {
  for (const pid of strays.splice(0)) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // already gone
    }
  }
  rmSync(dir, { recursive: true, force: true });
});

describe.skipIf(!posix)("spawn killGroup — descendants that ignore SIGTERM", () => {
  it("SIGKILLs a grandchild that traps SIGTERM after the group leader has already exited, on a timeout", async () => {
    const pidFile = join(dir, "gc.pid");
    const err = await spawn({
      cmd: node,
      args: ["-e", LEADER, pidFile],
      env,
      activityTimeout: 0,
      killGroup: true,
      killGraceMs: 400,
      timeout: 2500,
    }).catch((e) => e);
    expect(err).toBeInstanceOf(SpawnTimeoutError);
    expect(existsSync(pidFile)).toBe(true);
    const grandchild = Number(readFileSync(pidFile, "utf8"));
    strays.push(grandchild);
    expect(await waitUntil(() => !alive(grandchild), 4000)).toBe(true);
  }, 20_000);
});

describe.skipIf(!posix)("spawn killGroup — a host that exits right after the call settles", () => {
  it("still SIGKILLs a grandchild that traps SIGTERM, from its own exit", async () => {
    const pidFile = join(dir, "gc.pid");
    // a one-shot host: it calls spawn, lets the timeout kill the leader, and exits as soon as
    // the call has settled, well inside the grace period
    const host = join(dir, "host.ts");
    writeFileSync(
      host,
      `import { spawn } from ${JSON.stringify(join(import.meta.dirname, "subprocess.ts"))};
await spawn({ cmd: process.execPath, args: ["-e", ${JSON.stringify(LEADER)}, ${JSON.stringify(pidFile)}],
  env: { PATH: process.env.PATH ?? "" }, activityTimeout: 0, killGroup: true, killGraceMs: 30000, timeout: 1500 }).catch(() => {});
process.exit(0);
`,
    );
    const ran = spawnSync(node, ["--conditions=@arkwarden/source", host], {
      encoding: "utf8",
      timeout: 15_000,
    });
    expect(ran.status, ran.stderr).toBe(0);
    expect(existsSync(pidFile)).toBe(true);
    const grandchild = Number(readFileSync(pidFile, "utf8"));
    strays.push(grandchild);
    expect(await waitUntil(() => !alive(grandchild), 4000)).toBe(true);
  }, 20_000);
});

describe.skipIf(!posix)("spawn killGroup — a group that is already gone", () => {
  it("never signals the group id again once it has been seen empty, since the kernel may have reused it", async () => {
    const real = process.kill.bind(process);
    const groupSignals: Array<number | string> = [];
    const spy = vi.spyOn(process, "kill").mockImplementation(((
      pid: number,
      signal?: string | number,
    ) => {
      if (pid < 0 && signal !== 0) groupSignals.push(signal ?? "SIGTERM");
      return real(pid, signal as NodeJS.Signals);
    }) as typeof process.kill);
    try {
      // a leader with no descendants that dies on the first SIGTERM
      const err = await spawn({
        cmd: node,
        args: ["-e", "console.log('ready');setInterval(()=>{},1000)"],
        env,
        activityTimeout: 0,
        killGroup: true,
        killGraceMs: 600,
        timeout: 400,
      }).catch((e) => e);
      expect(err).toBeInstanceOf(SpawnTimeoutError);
      // past the end of the grace period: a watch that was not ended by the empty group would
      // have sent its SIGKILL to the (possibly reused) id by now
      await new Promise((r) => setTimeout(r, 1000));
    } finally {
      spy.mockRestore();
    }
    expect(groupSignals).toEqual(["SIGTERM"]);
  }, 20_000);
});

describe.skipIf(!posix)("terminateTrackedChildren — the host is being signalled", () => {
  it("gives a child the chance to clean up on SIGTERM before anything is killed", async () => {
    const marker = join(dir, "cleaned");
    const running = spawn({
      cmd: node,
      args: [
        "-e",
        `process.on('SIGTERM',()=>{require('fs').writeFileSync(${JSON.stringify(marker)},'x');process.exit(0)});console.log('ready');setInterval(()=>{},1000)`,
      ],
      env,
      activityTimeout: 0,
      killGroup: true,
      timeout: 15_000,
      onStdout: (chunk) => {
        if (chunk.includes("ready")) ready();
      },
    });
    let ready!: () => void;
    const isReady = new Promise<void>((r) => {
      ready = r;
    });
    await isReady;
    await terminateTrackedChildren(3000);
    await running;
    expect(existsSync(marker)).toBe(true);
  }, 20_000);

  it("SIGKILLs a child that ignores SIGTERM once the grace has run out", async () => {
    let ready!: () => void;
    const isReady = new Promise<void>((r) => {
      ready = r;
    });
    const running = spawn({
      cmd: node,
      args: ["-e", "process.on('SIGTERM',()=>{});console.log('ready');setInterval(()=>{},1000)"],
      env,
      activityTimeout: 0,
      killGroup: true,
      timeout: 15_000,
      onStdout: (chunk) => {
        if (chunk.includes("ready")) ready();
      },
    });
    await isReady;
    const started = performance.now();
    await terminateTrackedChildren(300);
    const result = await running;
    expect(performance.now() - started).toBeLessThan(5000);
    expect(result.stderr).toMatch(/killed by signal SIGKILL/);
  }, 20_000);

  it("waits for the whole group, not just its leader", async () => {
    const pidFile = join(dir, "gc.pid");
    let ready!: () => void;
    const isReady = new Promise<void>((r) => {
      ready = r;
    });
    const running = spawn({
      cmd: node,
      args: ["-e", LEADER, pidFile],
      env,
      activityTimeout: 0,
      killGroup: true,
      timeout: 15_000,
      onStdout: (chunk) => {
        if (chunk.includes("ready")) ready();
      },
    });
    await isReady;
    const grandchild = Number(readFileSync(pidFile, "utf8"));
    strays.push(grandchild);
    await terminateTrackedChildren(300);
    await running;
    expect(await waitUntil(() => !alive(grandchild), 2000)).toBe(true);
  }, 20_000);
});

describe.skipIf(!posix)("trackChild — a group the host cannot signal itself", () => {
  // a root-owned group (sudo unshare) answers EPERM to process.kill(-pid), so the signal has to be
  // delivered by the caller; the tracked child is then done when it has exited, not when the group
  // probe says so (that probe also answers EPERM)
  it("delivers SIGTERM, then SIGKILL after the grace, through the caller's own signaller", async () => {
    const child = nodeSpawn(
      node,
      ["-e", "process.on('SIGTERM',()=>{});console.log('ready');setInterval(()=>{},1000)"],
      { env, stdio: ["ignore", "pipe", "ignore"] },
    );
    await new Promise<void>((done) => child.stdout?.once("data", () => done()));
    const delivered: string[] = [];
    trackChild({
      child,
      killGroup: true,
      signalGroup: (signal) => {
        delivered.push(signal);
        child.kill(signal);
      },
    });
    const exited = new Promise<void>((done) => child.once("exit", () => done()));
    const direct = vi.spyOn(process, "kill");
    try {
      await terminateTrackedChildren(300);
      await exited;
      // never the host's own group kill, which a root-owned group would refuse
      expect(direct.mock.calls.filter(([pid]) => pid === -(child.pid ?? 0))).toEqual([]);
    } finally {
      direct.mockRestore();
      untrackChild(child);
    }
    expect(delivered).toEqual(["SIGTERM", "SIGKILL"]);
  }, 20_000);
});
