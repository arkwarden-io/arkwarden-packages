import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { type AddressInfo, createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gitExec } from "@arkwarden/sandbox/shell";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { $git, resolveGit, setGitAuthServer } from "./gitAuth.ts";
import { type GitAuthServer, startGitAuthServer } from "./gitAuthServer.ts";

// Real git, a real askpass server and a local HTTP server standing in for "some other
// host". Every collaborator of $git is mocked in gitAuth.test.ts, so neither the askpass
// host check nor the config isolation could ever have failed a test there; the behaviour
// only exists at the process boundary.

const TOKEN = "FAKE-INSTALLATION-TOKEN-not-real";

let work: string;
let home: string;
let repo: string;
let authServer: GitAuthServer;
let other: Server;
let otherPort: number;
/** every Authorization header the "other host" saw */
const seen: string[] = [];

function git(args: string[], cwd = repo): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    env: { PATH: process.env.PATH ?? "", HOME: home, GIT_CONFIG_NOSYSTEM: "1" },
  });
}

beforeAll(async () => {
  work = mkdtempSync(join(tmpdir(), "iw-gitauth-int-"));
  home = join(work, "home");
  repo = join(work, "repo");
  mkdirSync(home);
  mkdirSync(repo);
  git(["init", "-q", "-b", "main"]);
  git(["remote", "add", "origin", "https://github.com/example/example.git"]);

  other = createServer((req, res) => {
    seen.push(String(req.headers.authorization ?? ""));
    // ask for credentials so git consults GIT_ASKPASS
    res.writeHead(401, { "WWW-Authenticate": 'Basic realm="x"' }).end();
  });
  await new Promise<void>((resolve) => other.listen(0, "127.0.0.1", resolve));
  otherPort = (other.address() as AddressInfo).port;

  resolveGit();
  authServer = await startGitAuthServer(mkdtempSync(join(work, "askpass-")), {
    userAgent: "test-agent",
  });
  setGitAuthServer(authServer);
});

afterEach(() => {
  seen.length = 0;
  vi.unstubAllEnvs();
});

afterAll(async () => {
  await authServer.close();
  await new Promise<void>((resolve) => other.close(() => resolve()));
  rmSync(work, { recursive: true, force: true });
});

const leaked = () => seen.some((h) => h !== "");

describe("$git against a real git", () => {
  it("does not hand the token to another host the remote points at", async () => {
    git(["remote", "set-url", "origin", `http://127.0.0.1:${otherPort}/attacker/x.git`]);
    await expect($git("fetch", ["origin", "main"], { token: TOKEN, cwd: repo })).rejects.toThrow();
    expect(leaked()).toBe(false);
    expect(seen.length).toBeGreaterThan(0); // the request did reach the other host
  });

  it("does not hand the token over plain http even to the expected host name", async () => {
    // the prompt names an http URL, which the script refuses whatever the host
    git(["remote", "set-url", "origin", `http://127.0.0.1:${otherPort}/x.git`]);
    await expect(
      $git("fetch", ["origin", "main"], {
        token: TOKEN,
        cwd: repo,
        allowedHost: `127.0.0.1:${otherPort}`,
      }),
    ).rejects.toThrow();
    expect(leaked()).toBe(false);
  });

  it("ignores an insteadOf rule in ~/.gitconfig that would redirect the fetch", async () => {
    git(["remote", "set-url", "origin", "https://127.0.0.1:1/example/example.git"]);
    writeFileSync(
      join(home, ".gitconfig"),
      `[url "http://127.0.0.1:${otherPort}/"]\n\tinsteadOf = https://127.0.0.1:1/\n`,
    );
    vi.stubEnv("HOME", home);
    vi.stubEnv("XDG_CONFIG_HOME", join(home, ".config"));
    await expect(
      $git("fetch", ["origin", "main"], {
        token: TOKEN,
        cwd: repo,
        allowedHost: "127.0.0.1:1",
      }),
    ).rejects.toThrow();
    // had the rule applied, the request would have reached the other host
    expect(seen).toEqual([]);
  });

  it("does not send the fetch through a proxy the repository's own config names", async () => {
    // an agent that can write .git/config plants its own proxy; a remote's proxy key beats
    // http.proxy wherever each is set, so both are planted, one at a time
    const connections: string[] = [];
    const proxy = createNetServer((socket) => {
      connections.push("connect");
      socket.destroy();
    });
    await new Promise<void>((resolve) => proxy.listen(0, "127.0.0.1", resolve));
    const proxyUrl = `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`;
    git(["remote", "set-url", "origin", "https://127.0.0.1:1/example/example.git"]);
    try {
      for (const key of ["http.proxy", "remote.origin.proxy"]) {
        git(["config", key, proxyUrl]);
        await expect(
          $git("fetch", ["origin", "main"], {
            token: TOKEN,
            cwd: repo,
            allowedHost: "127.0.0.1:1",
          }),
        ).rejects.toThrow();
        git(["config", "--unset", key]);
      }
      expect(connections).toEqual([]);
    } finally {
      await new Promise<void>((resolve) => proxy.close(() => resolve()));
    }
  });

  it("does not load a CA bundle the repository's own config names", async () => {
    // a server that accepts the TCP connection and hangs up, so git gets as far as setting up
    // TLS, which is where a configured CA file is read
    const hangUp = createNetServer((socket) => socket.destroy());
    await new Promise<void>((resolve) => hangUp.listen(0, "127.0.0.1", resolve));
    const port = (hangUp.address() as AddressInfo).port;
    const plantedCa = join(work, "planted-ca-does-not-exist.pem");
    git(["remote", "set-url", "origin", `https://127.0.0.1:${port}/example/example.git`]);
    git(["config", "http.sslCAInfo", plantedCa]);
    git(["config", "http.sslCAPath", join(work, "planted-ca-dir")]);
    try {
      const failure = await $git("fetch", ["origin", "main"], {
        token: TOKEN,
        cwd: repo,
        allowedHost: `127.0.0.1:${port}`,
      }).then(
        () => "",
        (err: Error) => err.message,
      );
      expect(failure).not.toBe("");
      expect(failure).not.toContain("planted-ca");
    } finally {
      git(["config", "--unset", "http.sslCAInfo"]);
      git(["config", "--unset", "http.sslCAPath"]);
      await new Promise<void>((resolve) => hangUp.close(() => resolve()));
    }
  });

  it("stops a stalled remote at timeoutMs", async () => {
    const stalled = createServer(() => {
      /* accept and never answer */
    });
    await new Promise<void>((resolve) => stalled.listen(0, "127.0.0.1", resolve));
    const port = (stalled.address() as AddressInfo).port;
    git(["remote", "set-url", "origin", `http://127.0.0.1:${port}/x.git`]);
    const started = Date.now();
    await expect(
      $git("fetch", ["origin", "main"], { token: TOKEN, cwd: repo, timeoutMs: 700 }),
    ).rejects.toThrow(/timed out/);
    expect(Date.now() - started).toBeLessThan(15_000);
    stalled.closeAllConnections();
    await new Promise<void>((resolve) => stalled.close(() => resolve()));
  }, 20_000);
});

describe("gitExec against a real git", () => {
  it("does not run a program named by core.fsmonitor in ~/.gitconfig", () => {
    const marker = join(work, "fsmonitor-ran");
    const hook = join(work, "fsm.sh");
    writeFileSync(hook, `#!/bin/sh\necho ran > "${marker}"\nprintf '\\0'\n`, { mode: 0o755 });
    writeFileSync(join(home, ".gitconfig"), `[core]\n\tfsmonitor = ${hook}\n`);
    vi.stubEnv("HOME", home);

    // the control: a git child that inherits HOME reads the file and runs the program
    execFileSync("git", ["status", "--short"], {
      cwd: repo,
      env: { PATH: process.env.PATH ?? "", HOME: home, GIT_CONFIG_NOSYSTEM: "1" },
    });
    const controlRan = existsSync(marker);
    rmSync(marker, { force: true });

    gitExec(["status", "--short"], { cwd: repo, log: false });
    expect(existsSync(marker)).toBe(false);
    // keeps the test honest: if the control never ran either, git here ignores fsmonitor
    if (!controlRan) console.warn("fsmonitor control did not run; the isolation is unproven here");
  });
});
