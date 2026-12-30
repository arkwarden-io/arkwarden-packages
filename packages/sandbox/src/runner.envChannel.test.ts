// How a sandboxed command's environment reaches the root-side launcher under `sudo unshare`:
// as the head of its stdin (a file made for the launch), never in its argv, where
// /proc/<pid>/cmdline shows it to every process on the machine for as long as the command runs.
// The reader at the other end runs here under a real `bash` (no privilege needed), so the
// contract (names, awkward values, what is left of stdin for the command, a stream that ends
// early) is tested, not only the command line that carries it. The real chain is
// runner.envChannel.namespace.test.ts, where `sudo unshare` works.
import { EventEmitter } from "node:events";
import {
  closeSync,
  existsSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// the module is mocked below; the reader is run with the real one
const { spawnSync: realSpawnSync } =
  await vi.importActual<typeof import("node:child_process")>("node:child_process");

const cp = vi.hoisted(() => ({ spawn: vi.fn(), spawnSync: vi.fn() }));
const logs = vi.hoisted(() => ({ warning: vi.fn() }));

vi.mock("node:child_process", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:child_process")>();
  return { ...actual, spawn: cp.spawn, spawnSync: cp.spawnSync };
});

vi.mock("@arkwarden/core/logger", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@arkwarden/core/logger")>();
  return { ...actual, log: { ...actual.log, warning: logs.warning } };
});

// a fake child has no real process group
vi.mock("./subprocess.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./subprocess.ts")>();
  return { ...actual, trackChild: vi.fn(), untrackChild: vi.fn() };
});

// every sandbox program is "found" in /usr/bin: these tests are about the command line
vi.mock("./trustedBinary.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./trustedBinary.ts")>();
  return { ...actual, trustedBinary: (name: string) => `/usr/bin/${name}` };
});

class FakeProc extends EventEmitter {
  stdout = new EventEmitter();
  stderr = new EventEmitter();
  pid: number | undefined = 12345;
  unref = vi.fn();
  kill = vi.fn(() => true);
}

/** what each launch was given as stdin: the file its `stdio[0]` names, read while it is open. */
let stdinOfLaunch: Buffer | undefined;

/** where that file was made, by the descriptor's own link. */
let stdinPathOfLaunch: string | undefined;

/** `spawn` returns `proc` and records the stdin file it was given (it is closed once spawn returns). */
function spawnReturning(proc: FakeProc) {
  stdinOfLaunch = undefined;
  cp.spawn.mockImplementation((_cmd: string, _args: string[], opts: { stdio: unknown[] }) => {
    const fd = opts.stdio[0];
    stdinOfLaunch = typeof fd === "number" ? readFileSync(fd) : undefined;
    stdinPathOfLaunch = typeof fd === "number" ? readlinkSync(`/proc/self/fd/${fd}`) : undefined;
    return proc;
  });
}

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
  return import("./runner.ts");
}

type Shell = Awaited<ReturnType<typeof load>>;

/** the sudo method is the one available: the unprivileged probe fails, `sudo unshare` passes. */
function sudoOnly() {
  cp.spawnSync.mockImplementation((cmd: string) => {
    if (cmd === "git") return { status: 0, stdout: "/work/repo\n" };
    if (cmd === "/usr/bin/unshare") return { status: 1 };
    return { status: 0 };
  });
}

/** run one foreground command to exit 0 and hand back what was spawned. */
async function runToExit(shell: Shell, params: Partial<Parameters<Shell["runSandboxed"]>[0]> = {}) {
  const proc = new FakeProc();
  spawnReturning(proc);
  const result = shell.runSandboxed({
    command: "make build",
    env: { PATH: "/usr/bin" },
    cwd: shell.resolveShellWorkingDirectory(undefined),
    timeout: 5000,
    ...params,
  });
  result.catch(() => {});
  await vi.waitFor(() => expect(cp.spawn).toHaveBeenCalled());
  proc.emit("exit", 0);
  await result;
  const [cmd, args, opts] = cp.spawn.mock.calls[0] as [
    string,
    string[],
    { env: Record<string, string>; stdio: unknown[] },
  ];
  return { cmd, args, opts, script: args.at(-1) ?? "", stdin: stdinOfLaunch ?? Buffer.alloc(0) };
}

/**
 * Run the part of the launch that comes after the privilege drop under a real `bash`, with
 * `stdin` as the launcher's stdin: `payload` is the quoted script the dropped shell is given.
 */
function runDropped(script: string, stdin: Buffer | string) {
  const marker = "--no-new-privs -- '/usr/bin/bash' -c ";
  const start = script.indexOf(marker);
  if (start < 0) throw new Error("no dropped shell in the launch script");
  const quoted = script.slice(start + marker.length);
  // a regular file, as the launcher is given
  const path = join(tempDir, "stdin");
  writeFileSync(path, stdin);
  const fd = openSync(path, "r");
  try {
    return realSpawnSync("bash", ["-c", `bash -c ${quoted}`], {
      stdio: [fd, "pipe", "pipe"],
      env: { PATH: process.env.PATH ?? "/usr/bin", SANDBOX_PATH: process.env.PATH ?? "/usr/bin" },
      timeout: 20_000,
    });
  } finally {
    closeSync(fd);
  }
}

/** `env -0` output as a map. */
function parseEnv0(out: Buffer): Map<string, string> {
  const map = new Map<string, string>();
  for (const entry of out.toString("utf8").split("\0")) {
    const eq = entry.indexOf("=");
    if (eq > 0) map.set(entry.slice(0, eq), entry.slice(eq + 1));
  }
  return map;
}

let tempDir: string;

beforeEach(() => {
  vi.resetAllMocks();
  tempDir = mkdtempSync(join(tmpdir(), "sbx-envchan-"));
  vi.stubEnv("TEST_HOST_TEMP_DIR", tempDir);
  vi.stubEnv("CI", "true");
  vi.stubEnv("GITHUB_ACTIONS", "");
  vi.stubEnv("GITHUB_WORKSPACE", "/work/repo");
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(tempDir, { recursive: true, force: true });
});

const SECRET = "s3cr3t-value-0f9a7c";

describe("the command's environment under sudo unshare", () => {
  it("is on the launcher's stdin and in no argument of any program of the launch", async () => {
    sudoOnly();
    const shell = await load();
    const { cmd, args, opts, stdin } = await runToExit(shell, {
      env: { PATH: "/usr/bin", API_KEY: SECRET, LD_PRELOAD: "/work/repo/evil.so", KEEP: "1" },
    });
    expect(cmd).toBe("/usr/bin/sudo");
    const argv = [cmd, ...args].join("\n");
    expect(argv).not.toContain(SECRET);
    expect(argv).not.toContain("API_KEY");
    expect(argv).not.toContain("LD_PRELOAD");
    expect(argv).not.toContain("KEEP");
    // sudo's own environment is empty too
    expect(opts.env).toEqual({});
    // root's `env` has the trusted PATH and where the command's own PATH comes back from
    const rootEnv = args.filter((a) => /^[A-Za-z_][A-Za-z0-9_]*=/.test(a)).sort();
    expect(rootEnv).toEqual(["PATH=/usr/sbin:/usr/bin:/sbin:/bin", "SANDBOX_PATH=/usr/bin"]);
    const entries = stdin.toString("utf8").split("\0");
    expect(entries).toContain(`API_KEY=${SECRET}`);
    expect(entries).toContain("LD_PRELOAD=/work/repo/evil.so");
    expect(entries).toContain("KEEP=1");
    expect(entries).not.toContain("PATH=/usr/bin");
    // terminated by an empty entry, so a cut stream is told from a complete one
    expect(entries.slice(-2)).toEqual(["", ""]);
  });

  it("is a file for a command that had no stdin, which is closed over to /dev/null once it is read", async () => {
    sudoOnly();
    const shell = await load();
    const { opts, script } = await runToExit(shell, { env: { PATH: "/usr/bin", A: "1" } });
    // a descriptor, not a pipe: node's pipe is a socket pair, which makes bash source ~/.bashrc
    expect(typeof opts.stdio[0]).toBe("number");
    expect(opts.stdio.slice(1)).toEqual(["pipe", "pipe"]);
    expect(script).toContain("exec 0</dev/null; ");
  });

  it("is followed on the same stream by the command's own input, which it then keeps", async () => {
    sudoOnly();
    const shell = await load();
    const input = new TextEncoder().encode("plan\n");
    const { opts, stdin, script } = await runToExit(shell, {
      env: { PATH: "/usr/bin", A: "1" },
      input,
    });
    expect(typeof opts.stdio[0]).toBe("number");
    const sent = stdin.toString("utf8");
    expect(sent.startsWith("A=1\0")).toBe(true);
    expect(sent.endsWith("\0\0plan\n")).toBe(true);
    expect(script).not.toContain("exec 0</dev/null; ");
  });

  it("leaves no file behind: the stream is unlinked before the launch", async () => {
    sudoOnly();
    const shell = await load();
    await runToExit(shell, { env: { PATH: "/usr/bin", A: SECRET } });
    expect(readdirSync(dirname(stdinPathOfLaunch ?? ""))).toEqual([]);
  });

  it("makes the file in a directory the launch covers, so no command can reach it", async () => {
    sudoOnly();
    const shell = await load();
    const { script } = await runToExit(shell, { env: { PATH: "/usr/bin", A: SECRET } });
    const dir = dirname(stdinPathOfLaunch ?? "");
    expect(dir).not.toBe(tmpdir());
    const cover = `'/usr/bin/mount' -t tmpfs tmpfs '${dir}' || exit 125;`;
    expect(script).toContain(cover);
    expect(script.indexOf(cover)).toBeLessThan(script.indexOf("exec '/usr/bin/setpriv'"));
  });

  it("is carried the same way to a background command", async () => {
    sudoOnly();
    const shell = await load();
    const proc = new FakeProc();
    spawnReturning(proc);
    await shell.startBackground({
      command: "npm run dev",
      env: { PATH: "/usr/bin", TOKEN_LIKE: SECRET },
      cwd: shell.resolveShellWorkingDirectory(undefined),
    });
    const [, args, opts] = cp.spawn.mock.calls[0] as [string, string[], { stdio: unknown[] }];
    expect(args.join("\n")).not.toContain(SECRET);
    expect(typeof opts.stdio[0]).toBe("number");
    expect(stdinOfLaunch?.toString("utf8")).toContain(`TOKEN_LIKE=${SECRET}`);
  });

  it("is not carried to the unprivileged unshare method, whose env is the spawn's own", async () => {
    cp.spawnSync.mockImplementation((cmd: string) =>
      cmd === "git"
        ? { status: 0, stdout: "/work/repo\n" }
        : { status: cmd.endsWith("/sudo") ? 1 : 0 },
    );
    const shell = await load();
    const { cmd, opts } = await runToExit(shell, { env: { PATH: "/usr/bin", A: "1" } });
    expect(cmd).toBe("/usr/bin/unshare");
    expect(opts.env.A).toBe("1");
    expect(opts.stdio).toEqual(["ignore", "pipe", "pipe"]);
    expect(stdinOfLaunch).toBeUndefined();
  });

  it("is not carried under a name no shell can export, which is dropped and named in a warning", async () => {
    sudoOnly();
    const shell = await load();
    const { args, stdin } = await runToExit(shell, {
      env: { PATH: "/usr/bin", "INPUT_MAX-ITERATIONS": SECRET, "A=B": SECRET, OK: "1" },
    });
    expect([...args, stdin.toString("utf8")].join("\n")).not.toContain(SECRET);
    const sent = stdin.toString("utf8").split("\0");
    expect(sent).toContain("OK=1");
    expect(sent.some((e) => e.startsWith("INPUT_") || e.startsWith("A=B"))).toBe(false);
    const warned = logs.warning.mock.calls.map((c) => String(c[0])).join("\n");
    expect(warned).toContain("INPUT_MAX-ITERATIONS");
    expect(warned).not.toContain(SECRET);
  });
});

describe("the dropped shell's reader, run under a real bash", () => {
  const awkward: Record<string, string> = {
    PLAIN: "value",
    EMPTY: "",
    NEWLINES: "line one\nline two\n",
    TRAILING_SPACE: "  padded  ",
    QUOTES: `it's "quoted" and \`tick\` $(id) $HOME \\n`,
    DASH: "-n",
    EQUALS: "a=b=c",
    GLOB: "*",
    UNICODE: "héllo wörld ✓",
    LD_PRELOAD: "",
    BASH_ENV: "/nonexistent/rc",
    IFS_LIKE: " \t",
  };

  it("exports every name with its value intact, and leaves the rest of stdin to the command", async () => {
    sudoOnly();
    const shell = await load();
    const { script, stdin } = await runToExit(shell, {
      command: "env -0; cat",
      env: { PATH: process.env.PATH ?? "/usr/bin", ...awkward },
      input: new TextEncoder().encode("rest of stdin\n"),
    });
    const result = runDropped(script, stdin);
    expect(result.status).toBe(0);
    const out = result.stdout;
    const envPart = out.subarray(0, out.lastIndexOf(Buffer.from("rest of stdin\n")));
    const seen = parseEnv0(envPart);
    for (const [name, value] of Object.entries(awkward)) {
      expect(seen.get(name), name).toBe(value);
    }
    expect(out.toString("utf8").endsWith("rest of stdin\n")).toBe(true);
    // nothing of the reader itself is left in the command's environment
    expect([...seen.keys()].filter((k) => k.startsWith("__"))).toEqual([]);
  });

  it("gives a command with no input an empty stdin, not the environment it was started with", async () => {
    sudoOnly();
    const shell = await load();
    const { script, stdin } = await runToExit(shell, {
      command: "cat",
      env: { PATH: process.env.PATH ?? "/usr/bin", API_KEY: SECRET },
    });
    const result = runDropped(script, stdin);
    expect(result.status).toBe(0);
    expect(result.stdout.toString("utf8")).toBe("");
  });

  it("does not start the command when the environment stream ends before its terminator", async () => {
    sudoOnly();
    const shell = await load();
    const marker = join(tempDir, "ran");
    const { script, stdin } = await runToExit(shell, {
      command: `touch ${marker}`,
      env: { PATH: process.env.PATH ?? "/usr/bin", A: "1", B: "2" },
    });
    // the same stream cut before the terminator
    const cut = stdin.subarray(0, stdin.length - 2);
    const result = runDropped(script, cut);
    expect(result.status).toBe(125);
    expect(result.stderr.toString("utf8")).toContain("environment");
    expect(existsSync(marker)).toBe(false);

    // and an empty stdin is no environment at all
    expect(runDropped(script, "").status).toBe(125);
    expect(existsSync(marker)).toBe(false);
  });
});
