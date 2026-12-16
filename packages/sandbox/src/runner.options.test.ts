// what a host can ask of one sandboxed command beyond the shell's defaults: no network at
// all, a narrower allow-list, input on stdin, a home of its own, the blocking offline run,
// and the cap on what comes back. The namespace flags and seals are runner.test.ts's; the
// shell's own network is runner.network.test.ts's.
import { EventEmitter } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const cp = vi.hoisted(() => ({ spawn: vi.fn(), spawnSync: vi.fn() }));
const tracking = vi.hoisted(() => ({ trackChild: vi.fn(), untrackChild: vi.fn() }));

vi.mock("node:child_process", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:child_process")>();
  return { ...actual, spawn: cp.spawn, spawnSync: cp.spawnSync };
});

// a fake child has no real process group: nothing here may be left tracked for the exit handler
// to signal
vi.mock("./subprocess.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./subprocess.ts")>();
  return { ...actual, trackChild: tracking.trackChild, untrackChild: tracking.untrackChild };
});

// every sandbox program is "found" in /usr/bin: these tests are about the command line
vi.mock("./trustedBinary.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./trustedBinary.ts")>();
  return { ...actual, trustedBinary: (name: string) => `/usr/bin/${name}` };
});

class FakeStdin extends EventEmitter {
  written: Uint8Array[] = [];
  end = vi.fn((chunk: Uint8Array) => {
    this.written.push(chunk);
  });
}

class FakeProc extends EventEmitter {
  stdout = new EventEmitter();
  stderr = new EventEmitter();
  stdin = new FakeStdin();
  pid: number | undefined = 12345;
  unref = vi.fn();
  kill = vi.fn(() => true);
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
  const shell = await import("./runner.ts");
  return { network, shell };
}

type Shell = Awaited<ReturnType<typeof load>>["shell"];
type RunParams = Parameters<Shell["runSandboxed"]>[0];

/** what the last launch was given as stdin: under sudo unshare the command's environment, then its input. */
let stdinOfLaunch: Buffer | undefined;

/** run one command to exit 0 and hand back what was spawned. */
async function runToExit(shell: Shell, extra: Partial<RunParams> = {}) {
  const proc = new FakeProc();
  stdinOfLaunch = undefined;
  cp.spawn.mockImplementation((_cmd: string, _args: string[], opts: { stdio: unknown[] }) => {
    const fd = opts.stdio[0];
    stdinOfLaunch = typeof fd === "number" ? readFileSync(fd) : undefined;
    return proc;
  });
  const result = shell.runSandboxed({
    command: "make build",
    env: { PATH: "/usr/bin" },
    cwd: shell.resolveShellWorkingDirectory(undefined),
    timeout: shell.resolveShellTimeout(undefined),
    ...extra,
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
  return { proc, cmd, args, opts, script: args.at(-1) ?? "" };
}

/** how a probe's `status` is chosen: by what the invocation is. */
function probes(opts: { unshare: number; sudo?: number; netns: number }) {
  cp.spawnSync.mockImplementation((cmd: string, args: string[]) => {
    if (cmd === "git") return { status: 0, stdout: "/work/repo\n" };
    if (args.includes("--net")) return { status: opts.netns };
    if (cmd === "/usr/bin/unshare") return { status: opts.unshare };
    if (cmd === "/usr/bin/sudo") return { status: opts.sudo ?? 1 };
    return { status: 0 };
  });
}

let tempDir: string;

beforeEach(() => {
  vi.resetAllMocks();
  tempDir = mkdtempSync(join(tmpdir(), "sbx-shellopt-"));
  vi.stubEnv("TEST_HOST_TEMP_DIR", tempDir);
  vi.stubEnv("CI", "true");
  vi.stubEnv("GITHUB_ACTIONS", "");
  vi.stubEnv("GITHUB_WORKSPACE", "/work/repo");
});

afterEach(async () => {
  vi.unstubAllEnvs();
  rmSync(tempDir, { recursive: true, force: true });
});

describe("a command with no network", () => {
  it("gets a namespace with a loopback and nothing else: no relay, no proxy, every socket covered", async () => {
    probes({ unshare: 0, netns: 0 });
    const { network, shell } = await load();
    const { cmd, args, opts, script } = await runToExit(shell, { network: "none" });
    expect(cmd).toBe("/usr/bin/unshare");
    expect(args.slice(0, 4)).toEqual(["--pid", "--fork", "--mount-proc", "--net"]);
    expect(script).toContain("ip link set lo up 2>/dev/null || ifconfig lo up 2>/dev/null; ");
    // no relay is started and no proxy socket is bound
    expect(script).not.toContain(`${process.execPath}' -e `);
    expect(script).not.toContain("-c --bind");
    expect(script).toContain(
      `'/usr/bin/mount' -t tmpfs tmpfs '${network.egressSocketDir()}' || exit 125;`,
    );
    for (const key of ["HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy", "NO_PROXY"]) {
      expect(opts.env, key).not.toHaveProperty(key);
    }
    // and no proxy was started for it
    expect(network.egressSocketPath()).toBeUndefined();
  });

  it("stays offline when the policy is open, and says nothing of the open network", async () => {
    probes({ unshare: 0, netns: 0 });
    const { network, shell } = await load();
    network.configureShellNetwork({ mode: "open", hosts: [] });
    const { args, script } = await runToExit(shell, { network: "none" });
    expect(args).toContain("--net");
    expect(script).toContain("ip link set lo up");
    expect(network.shellNetworkUnavailable()).toBeUndefined();
  });

  it("is refused, and the refusal recorded, when the runner cannot give it a namespace", async () => {
    probes({ unshare: 0, netns: 1 });
    const { network, shell } = await load();
    network.configureShellNetwork({ mode: "open", hosts: [] });
    await expect(
      shell.runSandboxed({
        command: "make build",
        env: {},
        cwd: "/work/repo",
        timeout: 1000,
        network: "none",
      }),
    ).rejects.toThrow(
      "the sandboxed command was not started: this runner cannot give it its own network namespace (it needs `unshare --net`, `ip` and `setpriv`), so it cannot be run without a network.",
    );
    expect(cp.spawn).not.toHaveBeenCalled();
    expect(network.shellNetworkUnavailable()).toContain("cannot be run without a network");
  });

  it("drops to the user after the loopback is up under sudo unshare", async () => {
    probes({ unshare: 1, sudo: 0, netns: 0 });
    const { shell } = await load();
    const { cmd, args, script } = await runToExit(shell, { network: "none" });
    expect(cmd).toBe("/usr/bin/sudo");
    expect(args).toContain("--net");
    const loopback = script.indexOf(
      "ip link set lo up 2>/dev/null || ifconfig lo up 2>/dev/null; ",
    );
    expect(loopback).toBeGreaterThan(-1);
    expect(loopback).toBeLessThan(script.indexOf("exec '/usr/bin/setpriv'"));
    expect(script).not.toContain(`${process.execPath}' -e `);
  });

  it("runs as plain bash outside CI, network or none", async () => {
    vi.stubEnv("CI", "false");
    const { shell } = await load();
    const { cmd, args } = await runToExit(shell, { network: "none" });
    expect(cmd).toBe("bash");
    expect(args).toEqual(["-c", "make build"]);
    expect(cp.spawnSync).not.toHaveBeenCalled();
  });
});

describe("a command with its own allow-list", () => {
  it("is given the socket of a proxy for exactly its hosts, started once", async () => {
    probes({ unshare: 0, netns: 0 });
    const { network, shell } = await load();
    network.configureShellNetwork({ mode: "allowlist", hosts: ["registry.npmjs.org"] });
    const hosts = ["api.example.com"];
    const { script } = await runToExit(shell, { egressHosts: hosts });
    const scoped = network.egressSocketPath(hosts);
    expect(scoped).toBeDefined();
    expect(scoped).not.toBe(network.egressSocketPath());
    expect(script).toContain(`'/usr/bin/mount' -c --bind '${scoped}' /dev/fd/9 || exit 125;`);
    // the run's own proxy was never started for it
    expect(network.egressSocketPath()).toBeUndefined();

    cp.spawn.mockClear();
    const again = await runToExit(shell, { egressHosts: [...hosts] });
    expect(again.script).toContain(`--bind '${scoped}' /dev/fd/9`);
    expect(network.egressSocketPath(hosts)).toBe(scoped);
  });

  it("shares the run's proxy when its hosts are the run's", async () => {
    probes({ unshare: 0, netns: 0 });
    const { network, shell } = await load();
    network.configureShellNetwork({ mode: "allowlist", hosts: ["a.example.com", "b.example.com"] });
    const { script } = await runToExit(shell, { egressHosts: ["b.example.com", "a.example.com"] });
    const run = network.egressSocketPath();
    expect(run).toBeDefined();
    expect(script).toContain(`--bind '${run}' /dev/fd/9`);
  });

  it("is ignored when the policy is open", async () => {
    probes({ unshare: 0, netns: 0 });
    const { network, shell } = await load();
    network.configureShellNetwork({ mode: "open", hosts: [] });
    const { args } = await runToExit(shell, { egressHosts: ["api.example.com"] });
    expect(args).not.toContain("--net");
    expect(network.egressSocketPath(["api.example.com"])).toBeUndefined();
  });
});

describe("stdin", () => {
  it("is closed unless the host gives input, and then written whole and ended", async () => {
    probes({ unshare: 0, netns: 0 });
    const { network, shell } = await load();
    network.configureShellNetwork({ mode: "open", hosts: [] });
    const without = await runToExit(shell);
    expect(without.opts.stdio).toEqual(["ignore", "pipe", "pipe"]);
    expect(without.proc.stdin.end).not.toHaveBeenCalled();

    cp.spawn.mockClear();
    const input = new TextEncoder().encode("plan\n");
    const withInput = await runToExit(shell, { input });
    expect(withInput.opts.stdio).toEqual(["pipe", "pipe", "pipe"]);
    expect(withInput.proc.stdin.end).toHaveBeenCalledWith(input);
    // a command that exits without reading its input is not our failure
    expect(withInput.proc.stdin.listenerCount("error")).toBe(1);
    expect(() => withInput.proc.stdin.emit("error", new Error("EPIPE"))).not.toThrow();
  });
});

describe("a home of its own", () => {
  it("mounts a private tmpfs home and points the command's HOME, XDG and TMPDIR into it", async () => {
    probes({ unshare: 0, netns: 0 });
    const { network, shell } = await load();
    network.configureShellNetwork({ mode: "open", hosts: [] });
    const home = join(tempDir, "tool-home");
    const { opts, script } = await runToExit(shell, { privateHome: home });
    const { uid, gid } = userInfo();
    const mount = `'/usr/bin/mount' -t tmpfs -o mode=0700,uid=${uid},gid=${gid} tmpfs '${home}' || {`;
    expect(script).toContain(mount);
    expect(script).toContain(
      `mkdir -p -m 0700 '${home}/.tmp' '${home}/.config' '${home}/.local/share' '${home}/.cache' '${home}/.local/state' '${home}/.run'; make build`,
    );
    // made by the user after the drop, not by root before the seals
    expect(script.indexOf("mkdir -p -m 0700")).toBeGreaterThan(script.indexOf(mount));
    expect(script.indexOf("mkdir -p -m 0700")).toBeGreaterThan(
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the shell's own expansion
      script.indexOf('export PATH="${SANDBOX_PATH:-$PATH}"'),
    );
    expect(opts.env.HOME).toBe(home);
    expect(opts.env.TMPDIR).toBe(join(home, ".tmp"));
    expect(opts.env.XDG_CONFIG_HOME).toBe(join(home, ".config"));
  });

  it("is the shell's home, with nothing mounted, when none is given", async () => {
    probes({ unshare: 0, netns: 0 });
    const { network, shell } = await load();
    network.configureShellNetwork({ mode: "open", hosts: [] });
    const { opts, script } = await runToExit(shell);
    expect(opts.env.HOME).toBe(join(tempDir, "shell-home"));
    expect(opts.env).not.toHaveProperty("TMPDIR");
    expect(script).not.toContain("mkdir -p -m 0700");
    expect(script).not.toContain("tmpfs -o mode=0700");
  });

  it("is created by the dropped user under sudo unshare too", async () => {
    probes({ unshare: 1, sudo: 0, netns: 0 });
    const { network, shell } = await load();
    network.configureShellNetwork({ mode: "open", hosts: [] });
    const home = join(tempDir, "tool-home");
    const { args, script } = await runToExit(shell, { privateHome: home });
    // the command's environment is on stdin, not in argv
    expect(args.join("\n")).not.toContain("HOME=");
    expect(stdinOfLaunch?.toString("utf8")).toContain(`HOME=${home}\0`);
    const inner = script.slice(script.indexOf("exec '/usr/bin/setpriv'"));
    expect(inner).toContain(`mkdir -p -m 0700 '\\''${home}/.tmp'\\''`);
  });
});

describe("runSandboxedOfflineSync", () => {
  it("refuses where there is no sandbox", async () => {
    vi.stubEnv("CI", "false");
    const { shell } = await load();
    expect(() =>
      shell.runSandboxedOfflineSync({
        command: "true",
        env: {},
        cwd: "/work/repo",
        timeout: 1000,
        maxBuffer: 1024,
      }),
    ).toThrow("no sandbox on this runner: unshare and sudo unshare are both unavailable");
  });

  it("runs the command blocking, sealed and in a namespace with no route out", async () => {
    probes({ unshare: 0, netns: 0 });
    const { shell } = await load();
    const result = shell.runSandboxedOfflineSync({
      command: "make check",
      env: { PATH: "/usr/bin" },
      cwd: "/work/repo",
      timeout: 2000,
      maxBuffer: 4096,
    });
    const call = cp.spawnSync.mock.calls.find(
      ([cmd, args]) =>
        cmd === "/usr/bin/unshare" && (args as string[]).at(-1)?.includes("make check"),
    ) as [string, string[], Record<string, unknown>];
    expect(call).toBeDefined();
    const [, args, opts] = call;
    expect(args.slice(0, 4)).toEqual(["--pid", "--fork", "--mount-proc", "--net"]);
    const script = args.at(-1) ?? "";
    expect(script).toContain("ip link set lo up");
    expect(script).not.toContain(`${process.execPath}' -e `);
    expect(script).toContain("'/usr/bin/mount' -o remount,bind,ro '/work/repo/.git'");
    expect(script).toContain("cd -- '/work/repo'");
    expect(opts).toMatchObject({
      cwd: "/work/repo",
      encoding: "utf-8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 12_000,
      maxBuffer: 4096,
    });
    expect((opts.env as Record<string, string>).SANDBOX_PATH).toBe("/usr/bin");
    expect(result).toEqual({ status: 0, stdout: "", stderr: "" });
  });

  it("hands back the command's status, streams and spawn error", async () => {
    cp.spawnSync.mockImplementation((cmd: string, args: string[]) => {
      if (cmd === "git") return { status: 0, stdout: "/work/repo\n" };
      if (args.at(-1)?.includes("make check")) {
        return { status: 2, stdout: "out", stderr: "err", error: new Error("ETIMEDOUT") };
      }
      return { status: 0 };
    });
    const { shell } = await load();
    expect(
      shell.runSandboxedOfflineSync({
        command: "make check",
        env: {},
        cwd: "/work/repo",
        timeout: 1000,
        maxBuffer: 1024,
      }),
    ).toEqual({ status: 2, stdout: "out", stderr: "err", error: "ETIMEDOUT" });
  });

  it("is refused when the runner cannot give it a network namespace", async () => {
    probes({ unshare: 0, netns: 1 });
    const { shell } = await load();
    expect(() =>
      shell.runSandboxedOfflineSync({
        command: "make check",
        env: {},
        cwd: "/work/repo",
        timeout: 1000,
        maxBuffer: 1024,
      }),
    ).toThrow("so it cannot be run without a network");
  });
});

describe("capOutput", () => {
  it("returns output at the limit as it is", async () => {
    const { shell } = await load();
    const output = "x".repeat(shell.MAX_OUTPUT_CHARS);
    expect(shell.capOutput(output)).toBe(output);
  });

  it("keeps the tail past the limit and saves the whole output in the run's temp dir", async () => {
    const { shell } = await load();
    const output = `${"a".repeat(7)}${"b".repeat(shell.MAX_OUTPUT_CHARS)}`;
    const capped = shell.capOutput(output);
    const match = /^\.\.\. \[7 chars truncated; output saved to (.+)\] \.\.\.\n/.exec(capped);
    expect(match).not.toBeNull();
    const saved = match?.[1] ?? "";
    expect(saved.startsWith(join(tempDir, "shell-"))).toBe(true);
    expect(saved.endsWith(".log")).toBe(true);
    expect(readFileSync(saved, "utf8")).toBe(output);
    expect(capped.slice(match?.[0].length)).toBe("b".repeat(shell.MAX_OUTPUT_CHARS));
  });
});

describe("sandboxMode", () => {
  it("is sandboxed where the runner has a sandbox", async () => {
    probes({ unshare: 0, netns: 0 });
    const { shell } = await load();
    expect(shell.sandboxMode()).toBe("sandboxed");
  });

  it("is unavailable in CI without one, and unsandboxed outside CI", async () => {
    probes({ unshare: 1, sudo: 1, netns: 1 });
    const ci = await load();
    expect(ci.shell.sandboxMode()).toBe("unavailable");
    vi.stubEnv("CI", "false");
    const local = await load();
    expect(local.shell.sandboxMode()).toBe("unsandboxed");
  });
});

describe("the socket a command is bound to", () => {
  it("is checked as a socket for a proxy and as a regular file for the probe's stand-in", async () => {
    probes({ unshare: 0, netns: 0 });
    const { network, shell } = await load();
    network.configureShellNetwork({ mode: "allowlist", hosts: [] });
    const { script } = await runToExit(shell);
    const socket = network.egressSocketPath() ?? "";
    const bound = network.egressBoundSocketPath();
    expect(script).toContain(`[ -f '${bound}' ] && [ ! -L '${bound}' ] || exit 125;`);
    expect(script).toContain(
      `[ ! -L '${bound}' ] && [ '${bound}' -ef /dev/fd/9 ] && [ -f /dev/fd/9 ] || exit 125;`,
    );
    expect(script).toContain(
      `[ ! -L '${socket}' ] && [ -S '${socket}' ] && [ "$('/usr/bin/stat' -c %d:%i '${socket}')" = `,
    );

    const probe = cp.spawnSync.mock.calls.find(([, args]) => (args as string[]).includes("--net"));
    const probeScript = ((probe?.[1] ?? []) as string[]).at(-1) ?? "";
    const stand = join(network.egressSocketDir(), "probe.sock");
    expect(probeScript).toContain(
      `[ ! -L '${stand}' ] && [ -f '${stand}' ] && [ "$('/usr/bin/stat' -c %d:%i '${stand}')" = `,
    );
  });

  it("refuses a socket this run did not make", async () => {
    const { shell } = await load();
    expect(() =>
      shell.egressBindScript(
        { mount: "/usr/bin/mount", stat: "/usr/bin/stat" },
        "/tmp/bound",
        "1:2",
        join(tempDir, "nobody-made-this.sock"),
      ),
    ).toThrow("the shell's network proxy socket was not made by this run; refusing to bind it");
  });
});

describe("the command's PATH", () => {
  it("comes back after the drop from SANDBOX_PATH, empty when the host gives none", async () => {
    probes({ unshare: 0, netns: 0 });
    const { network, shell } = await load();
    network.configureShellNetwork({ mode: "open", hosts: [] });
    const withPath = await runToExit(shell, { env: { PATH: "/opt/tools/bin" } });
    expect(withPath.opts.env.SANDBOX_PATH).toBe("/opt/tools/bin");
    cp.spawn.mockClear();
    const without = await runToExit(shell, { env: {} });
    expect(without.opts.env.SANDBOX_PATH).toBe("");
  });
});
