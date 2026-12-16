import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setLogger } from "@arkwarden/core/logger";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { resetSandboxHost, type SandboxHost, setSandboxHost } from "./host.ts";
import {
  announceOpenShellNetwork,
  configureShellNetwork,
  egressBoundSocketPath,
  egressSocketDir,
  ensureEgressProxy,
  ensureScopedEgressProxy,
  netnsStartupScript,
  noteShellNetworkUnavailable,
  refusedEgress,
  resetShellNetwork,
  SANDBOX_PROXY_PORT,
  shellNetworkPolicy,
  shellNetworkUnavailable,
  shellProxyEnv,
} from "./network.ts";

describe("the namespace start-up script", () => {
  const script = netnsStartupScript({
    socketPath: "/tmp/it's/p.sock",
    nodePath: "/opt/node/bin/node",
  });

  it("brings loopback up, starts the relay, and exits nonzero if it never listens", () => {
    expect(script).toContain("ip link set lo up");
    expect(script).toContain(`'/opt/node/bin/node' -e `);
    expect(script).toContain(` ${SANDBOX_PROXY_PORT} `);
    expect(script).toContain(`/dev/tcp/127.0.0.1/${SANDBOX_PROXY_PORT}`);
    expect(script).toContain("exit 97");
  });

  it("quotes the socket path", () => {
    expect(script).toContain(`'/tmp/it'\\''s/p.sock'`);
  });

  it("starts the relay as the dropped user when given privilege-drop args", () => {
    const dropped = netnsStartupScript({
      socketPath: "/tmp/p.sock",
      nodePath: "/opt/node/bin/node",
      dropArgs: ["--reuid=1001", "--regid=121", "--clear-groups", "--no-new-privs", "--"],
    });
    expect(dropped).toContain(
      "setpriv --reuid=1001 --regid=121 --clear-groups --no-new-privs -- '/opt/node/bin/node' -e",
    );
    expect(script).not.toContain("setpriv");
  });

  it("names the host in the error it prints when the relay does not start, and only then", () => {
    const labelled = netnsStartupScript({
      socketPath: "/tmp/p.sock",
      nodePath: "/opt/node/bin/node",
      label: "test-host",
    });
    expect(labelled).toContain("echo 'test-host: the shell'\\''s network relay did not start'");
    expect(script).toContain("echo 'the shell'\\''s network relay did not start'");
  });
});

describe("shellProxyEnv", () => {
  it("points every proxy variable at the loopback relay and bypasses only loopback", () => {
    const env = shellProxyEnv();
    const url = `http://127.0.0.1:${SANDBOX_PROXY_PORT}`;
    for (const key of ["HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy"]) {
      expect(env[key]).toBe(url);
    }
    expect(env.NO_PROXY).toBe("localhost,127.0.0.1,::1");
    expect(env.no_proxy).toBe(env.NO_PROXY);
    expect(env.NODE_USE_ENV_PROXY).toBe("1");
  });
});

/** the first line a proxy answers a CONNECT with, through its unix socket. */
function connectStatus(socketPath: string, target: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = connect(socketPath);
    let data = "";
    socket.on("error", reject);
    socket.on("data", (chunk) => {
      data += chunk.toString("latin1");
      const end = data.indexOf("\r\n");
      if (end !== -1) {
        socket.destroy();
        resolve(data.slice(0, end));
      }
    });
    socket.on("connect", () => {
      socket.write(`CONNECT ${target}:443 HTTP/1.1\r\nHost: ${target}:443\r\n\r\n`);
    });
  });
}

describe("the shell's network, as the host words it", () => {
  const lines: { level: string; text: string }[] = [];

  function install(host: Partial<SandboxHost> = {}): void {
    setSandboxHost({
      label: "test-host",
      tempDir: () => undefined,
      credentialEnv: { names: [], pointers: [] },
      ...host,
    });
  }

  beforeEach(() => {
    lines.length = 0;
    const record =
      (level: string) =>
      (...args: unknown[]) =>
        lines.push({ level, text: args.map(String).join(" ") });
    setLogger({
      info: record("info"),
      warning: record("warning"),
      error: record("error"),
      success: record("success"),
      debug: record("debug"),
    });
  });

  afterEach(async () => {
    await resetShellNetwork();
    resetSandboxHost();
    setLogger(undefined);
  });

  it("allows nothing until the host sets an allow-list, and forgets it on reset", async () => {
    expect(shellNetworkPolicy()).toEqual({ mode: "allowlist", hosts: [], extra: [] });
    configureShellNetwork({ mode: "open", hosts: ["registry.npmjs.org"] });
    expect(shellNetworkPolicy().mode).toBe("open");
    await resetShellNetwork();
    expect(shellNetworkPolicy()).toEqual({ mode: "allowlist", hosts: [], extra: [] });
  });

  it("refuses an allow-list holding an entry that is not valid, such as a public-suffix wildcard", () => {
    expect(() =>
      configureShellNetwork({ mode: "allowlist", hosts: ["a.example.com", "*.co.uk"] }),
    ).toThrow(/allow-list entry "\*\.co\.uk"/);
    expect(() => configureShellNetwork({ mode: "allowlist", hosts: ["*.com"] })).toThrow(
      /allow-list entry/,
    );
    expect(shellNetworkPolicy().hosts).toEqual([]);
    // the hosts are not used in open mode
    expect(() => configureShellNetwork({ mode: "open", hosts: [] })).not.toThrow();
  });

  it("refuses a different allow-list once the proxy has started, and takes the same one again", async () => {
    install();
    configureShellNetwork({ mode: "allowlist", hosts: ["a.example.com", "b.example.com"] });
    await ensureEgressProxy();
    expect(() =>
      configureShellNetwork({ mode: "allowlist", hosts: ["b.example.com", "a.example.com"] }),
    ).not.toThrow();
    expect(() => configureShellNetwork({ mode: "allowlist", hosts: ["a.example.com"] })).toThrow(
      /cannot change once its proxy has started/,
    );
    expect(shellNetworkPolicy().hosts).toEqual(["b.example.com", "a.example.com"]);
  });

  it("refuses to start a proxy without a host", async () => {
    resetSandboxHost();
    await expect(ensureEgressProxy()).rejects.toThrow("the sandbox has no host");
  });

  it("names the host in a refused tunnel's status line, and logs the refusal once in the generic words", async () => {
    install();
    const proxy = await ensureEgressProxy();
    const status = await connectStatus(proxy.socketPath, "attacker.example.org");
    expect(status).toContain("Refused by the test-host shell network allow-list (not-allowed)");
    await connectStatus(proxy.socketPath, "attacker.example.org");
    const refusals = lines.filter((line) => line.level === "warning");
    expect(refusals).toEqual([
      { level: "warning", text: "» shell network: refused attacker.example.org (not-allowed)" },
    ]);
    expect(lines).toContainEqual({
      level: "info",
      text: "» shell network: the shell runs in its own network namespace; 0 allow-listed hosts, everything else is refused",
    });
  });

  it("logs in the host's words when it gives them", async () => {
    install({
      egressRefusedMessage: (host, reason) => `host refused ${host} for ${reason}`,
      egressStartedMessage: (n) => `host proxy with ${n}`,
      scopedEgressStartedMessage: (n) => `host scoped proxy with ${n}`,
      openNetworkMessage: "host network is open",
    });
    configureShellNetwork({ mode: "allowlist", hosts: ["registry.npmjs.org"] });
    const proxy = await ensureEgressProxy();
    await ensureScopedEgressProxy(["a.example.com", "b.example.com"]);
    await connectStatus(proxy.socketPath, "attacker.example.org");
    announceOpenShellNetwork();
    announceOpenShellNetwork();
    expect(lines).toEqual([
      { level: "info", text: "host proxy with 1" },
      { level: "info", text: "host scoped proxy with 2" },
      { level: "warning", text: "host refused attacker.example.org for not-allowed" },
      { level: "warning", text: "host network is open" },
    ]);
  });

  it("hands the host's wording the requested name as the status line shows it", async () => {
    const seen: string[] = [];
    install({
      egressRefusedMessage: (host) => {
        seen.push(host);
        return `host refused ${host}`;
      },
    });
    const proxy = await ensureEgressProxy();
    await connectStatus(proxy.socketPath, "[::1]");
    expect(seen).toEqual(["(not a hostname)"]);
  });

  it("says a command got its own allow-list in the generic words", async () => {
    install();
    await ensureScopedEgressProxy(["a.example.com"]);
    expect(lines).toContainEqual({
      level: "info",
      text: "» shell network: a command gets its own allow-list of 1 hosts",
    });
  });

  it("adds up what every proxy refused, most-requested first", async () => {
    install();
    const run = await ensureEgressProxy();
    const scoped = await ensureScopedEgressProxy(["a.example.com"]);
    await connectStatus(run.socketPath, "one.example.org");
    await connectStatus(scoped.socketPath, "two.example.org");
    await connectStatus(scoped.socketPath, "two.example.org");
    await connectStatus(run.socketPath, "two.example.org");
    expect(refusedEgress()).toEqual([
      { host: "two.example.org", reason: "not-allowed", count: 3 },
      { host: "one.example.org", reason: "not-allowed", count: 1 },
    ]);
  });

  it("logs a bounded number of distinct refused hosts, then says the rest are not listed", async () => {
    install();
    const proxy = await ensureEgressProxy();
    for (let i = 0; i < 260; i++) await connectStatus(proxy.socketPath, `x${i}.attacker.example`);
    const refusals = lines.filter(
      (line) => line.level === "warning" && line.text.includes("refused"),
    );
    expect(refusals.length).toBeLessThanOrEqual(201);
    expect(refusals.at(-1)?.text).toMatch(/further refused hosts/);
    expect(refusals.filter((line) => line.text.includes("further refused hosts"))).toHaveLength(1);
  }, 30_000);

  it("has refused nothing before any proxy starts", () => {
    install();
    expect(refusedEgress()).toEqual([]);
  });

  it("starts one proxy per distinct narrower list, whatever its order or repeats", async () => {
    install();
    const first = await ensureScopedEgressProxy(["a.example.com", "b.example.com"]);
    const again = await ensureScopedEgressProxy([
      "b.example.com",
      "a.example.com",
      "a.example.com",
    ]);
    const other = await ensureScopedEgressProxy(["c.example.com"]);
    expect(again).toBe(first);
    expect(other).not.toBe(first);
    expect(lines.filter((line) => line.text.includes("its own allow-list"))).toHaveLength(2);
  });

  it("keeps the sockets under the host's temp dir when a socket path there fits", () => {
    const temp = mkdtempSync(join(tmpdir(), "sbx-net-"));
    try {
      install({ tempDir: () => temp });
      const dir = egressSocketDir();
      expect(dir.startsWith(join(temp, "egress-"))).toBe(true);
      expect(egressBoundSocketPath()).toBe(`${dir}-bound`);
      expect(existsSync(`${dir}-bound`)).toBe(true);
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  });

  it("moves the sockets to the system temp dir when the host's is too deep for a socket path", () => {
    const temp = mkdtempSync(join(tmpdir(), "sbx-net-"));
    const deep = join(temp, "d".repeat(60), "e".repeat(40));
    mkdirSync(deep, { recursive: true });
    try {
      install({ tempDir: () => deep });
      const dir = egressSocketDir();
      expect(dir.startsWith(join(tmpdir(), "sandbox-egress-"))).toBe(true);
      expect(join(dir, "proxy.sock").length).toBeLessThanOrEqual(100);
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  });

  it("takes an empty temp dir from the host as none, never the process's working directory", () => {
    install({ tempDir: () => "" });
    const dir = egressSocketDir();
    expect(dir.startsWith(join(tmpdir(), "egress-"))).toBe(true);
  });

  it("removes the socket directory and the bound file on reset", async () => {
    install();
    const dir = egressSocketDir();
    const bound = egressBoundSocketPath();
    expect(existsSync(bound)).toBe(true);
    await resetShellNetwork();
    expect(existsSync(dir)).toBe(false);
    expect(existsSync(bound)).toBe(false);
  });

  it("keeps why the shell was refused until reset", async () => {
    expect(shellNetworkUnavailable()).toBeUndefined();
    noteShellNetworkUnavailable("not started");
    expect(shellNetworkUnavailable()).toBe("not started");
    await resetShellNetwork();
    expect(shellNetworkUnavailable()).toBeUndefined();
  });
});
