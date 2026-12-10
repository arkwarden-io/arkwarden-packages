import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ASKPASS_DIR_PREFIX, type GitAuthServer, startGitAuthServer } from "./gitAuthServer.ts";

let server: GitAuthServer | undefined;

// every directory a test makes is removed once the test is over, and the removal is checked:
// the server writes its scripts into a directory the caller owns, so the caller cleans it up
const madeDirs: string[] = [];

afterEach(async () => {
  if (server) {
    await server.close();
    server = undefined;
  }
  const dirs = madeDirs.splice(0);
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  expect(dirs.filter((dir) => existsSync(dir))).toEqual([]);
});

function makeTmpdir(): string {
  const dir = mkdtempSync(join(tmpdir(), "askpass-test-"));
  madeDirs.push(dir);
  return dir;
}

describe("git auth server lifecycle", () => {
  it("starts and listens on a port", async () => {
    const tmp = makeTmpdir();
    server = await startGitAuthServer(tmp, { userAgent: "test-agent" });
    expect(server.port).toBeGreaterThan(0);
  });

  it("closes cleanly", async () => {
    const tmp = makeTmpdir();
    server = await startGitAuthServer(tmp, { userAgent: "test-agent" });
    const port = server.port;
    await server.close();
    server = undefined;

    // port should no longer accept connections
    const err = await fetch(`http://127.0.0.1:${port}/test`).catch((e) => e);
    expect(err).toBeInstanceOf(Error);
  });
});

describe("token delivery", () => {
  it("returns token on first request with valid code", async () => {
    const tmp = makeTmpdir();
    server = await startGitAuthServer(tmp, { userAgent: "test-agent" });
    const code = server.register("ghs_test_token_12345");

    const res = await fetch(`http://127.0.0.1:${server.port}/${code}`);
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toBe("ghs_test_token_12345");
  });

  it("returns 404 for unknown code", async () => {
    const tmp = makeTmpdir();
    server = await startGitAuthServer(tmp, { userAgent: "test-agent" });

    const res = await fetch(`http://127.0.0.1:${server.port}/nonexistent-code`);
    expect(res.status).toBe(404);
  });

  it("returns 400 for empty code", async () => {
    const tmp = makeTmpdir();
    server = await startGitAuthServer(tmp, { userAgent: "test-agent" });

    const res = await fetch(`http://127.0.0.1:${server.port}/`);
    expect(res.status).toBe(400);
  });

  it("returns 405 for non-GET methods", async () => {
    const tmp = makeTmpdir();
    server = await startGitAuthServer(tmp, { userAgent: "test-agent" });
    const code = server.register("token");

    const res = await fetch(`http://127.0.0.1:${server.port}/${code}`, { method: "POST" });
    expect(res.status).toBe(405);
  });
});

describe("code lifecycle (tamper detection)", () => {
  it("returns the token on repeated use while the code is active", async () => {
    // a single $git() call can produce multiple legitimate askpass requests:
    // git itself (username + password), git-lfs pre-push hook, custom hooks.
    // they must all succeed until $git()'s finally calls revoke().
    const tmp = makeTmpdir();
    server = await startGitAuthServer(tmp, { userAgent: "test-agent" });
    const code = server.register("ghs_active_test");

    for (let i = 0; i < 5; i++) {
      const res = await fetch(`http://127.0.0.1:${server.port}/${code}`);
      expect(res.status).toBe(200);
      expect(await res.text()).toBe("ghs_active_test");
    }
  });

  it("returns 409 after revoke (replay-after-call trap)", async () => {
    const tmp = makeTmpdir();
    server = await startGitAuthServer(tmp, { userAgent: "test-agent" });
    const code = server.register("ghs_tamper_test");

    const first = await fetch(`http://127.0.0.1:${server.port}/${code}`);
    expect(first.status).toBe(200);

    server.revoke(code);

    const replay = await fetch(`http://127.0.0.1:${server.port}/${code}`);
    expect(replay.status).toBe(409);
    expect(await replay.text()).toBe("compromised");
  });

  it("revoke() on an unknown code is a no-op", async () => {
    const tmp = makeTmpdir();
    const local = await startGitAuthServer(tmp, { userAgent: "test-agent" });
    server = local;
    expect(() => local.revoke("nonexistent")).not.toThrow();
  });

  it("each register() call produces an independent code", async () => {
    const tmp = makeTmpdir();
    server = await startGitAuthServer(tmp, { userAgent: "test-agent" });
    const code1 = server.register("token-a");
    const code2 = server.register("token-b");

    expect(code1).not.toBe(code2);

    const res1 = await fetch(`http://127.0.0.1:${server.port}/${code1}`);
    expect(await res1.text()).toBe("token-a");

    const res2 = await fetch(`http://127.0.0.1:${server.port}/${code2}`);
    expect(await res2.text()).toBe("token-b");
  });
});

describe("askpass script directory", () => {
  it("keeps the scripts in a private directory under the tmpdir, not in the tmpdir itself", async () => {
    const tmp = makeTmpdir();
    server = await startGitAuthServer(tmp, { userAgent: "test-agent" });
    const scriptPath = server.writeAskpassScript(server.register("ghs_x"));

    expect(dirname(scriptPath)).toBe(server.scriptDir);
    expect(dirname(server.scriptDir)).toBe(tmp);
    expect(basename(server.scriptDir).startsWith(ASKPASS_DIR_PREFIX)).toBe(true);
    // the name is unguessable, and neither the directory nor the script is open to others
    expect(basename(server.scriptDir).length).toBeGreaterThan(ASKPASS_DIR_PREFIX.length + 5);
    if (process.platform !== "win32") {
      expect(statSync(server.scriptDir).mode & 0o077).toBe(0);
      expect(statSync(scriptPath).mode & 0o077).toBe(0);
    }
  });

  it("gives each server its own directory, and removes it on close", async () => {
    const tmp = makeTmpdir();
    const a = await startGitAuthServer(tmp, { userAgent: "test-agent" });
    const b = await startGitAuthServer(tmp, { userAgent: "test-agent" });
    try {
      expect(a.scriptDir).not.toBe(b.scriptDir);
      const scriptPath = a.writeAskpassScript(a.register("ghs_x"));
      expect(existsSync(scriptPath)).toBe(true);
    } finally {
      await a.close();
      await b.close();
    }
    expect(existsSync(a.scriptDir)).toBe(false);
    expect(existsSync(b.scriptDir)).toBe(false);
  });
});

describe("askpass script generation", () => {
  it("writes an executable script file", async () => {
    const tmp = makeTmpdir();
    server = await startGitAuthServer(tmp, { userAgent: "test-agent" });
    const code = server.register("ghs_script_test");
    const scriptPath = server.writeAskpassScript(code);

    expect(existsSync(scriptPath)).toBe(true);
    expect(scriptPath.startsWith(tmp)).toBe(true);

    const content = readFileSync(scriptPath, "utf-8");
    expect(content).toContain("#!/usr/bin/env node");
    expect(content).toContain(String(server.port));
    expect(content).toContain(code);
    // token should NOT be in the script — only port and code
    expect(content).not.toContain("ghs_script_test");
  });

  it("script handles Username prompt locally (no server call)", async () => {
    const tmp = makeTmpdir();
    server = await startGitAuthServer(tmp, { userAgent: "test-agent" });
    const code = server.register("ghs_username_test");
    const scriptPath = server.writeAskpassScript(code);
    const content = readFileSync(scriptPath, "utf-8");

    // script checks for /^Username/i and returns "x-access-token" without HTTP
    expect(content).toContain("Username");
    expect(content).toContain("x-access-token");
  });

  it("each writeAskpassScript call produces a distinct script file", async () => {
    const tmp = makeTmpdir();
    server = await startGitAuthServer(tmp, { userAgent: "test-agent" });
    const code = server.register("ghs_distinct_test");

    const first = server.writeAskpassScript(code);
    const second = server.writeAskpassScript(code);
    expect(first).not.toBe(second);
    expect(existsSync(first)).toBe(true);
    expect(existsSync(second)).toBe(true);
  });
});

describe("revoked-entry trap window", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("forgets a revoked code after the trap window, replay then 404s instead of 409", async () => {
    const tmp = makeTmpdir();
    server = await startGitAuthServer(tmp, { userAgent: "test-agent" });
    const code = server.register("ghs_trap_expiry_test");

    // fake timers only around revoke() so the cleanup setTimeout is controllable;
    // the actual HTTP round-trips below run on real timers.
    vi.useFakeTimers();
    server.revoke(code);
    vi.advanceTimersByTime(60_001);
    vi.useRealTimers();

    const replay = await fetch(`http://127.0.0.1:${server.port}/${code}`);
    expect(replay.status).toBe(404);
  });

  it("close() clears pending trap timers and shuts the listener", async () => {
    const tmp = makeTmpdir();
    const local = await startGitAuthServer(tmp, { userAgent: "test-agent" });
    const code = local.register("ghs_close_with_pending_trap");
    local.revoke(code);

    // must not hang or throw with a revoked entry's timer still pending
    await local.close();

    const err = await fetch(`http://127.0.0.1:${local.port}/${code}`).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
  });
});

describe("github token revocation on replay", () => {
  let apiServer: Server | undefined;

  afterEach(async () => {
    vi.unstubAllEnvs();
    if (apiServer) {
      const closing = apiServer;
      apiServer = undefined;
      await new Promise<void>((resolve) => closing.close(() => resolve()));
    }
  });

  it("DELETEs the installation token at GITHUB_API_URL when a revoked code is replayed", async () => {
    const received = Promise.withResolvers<{ method: string; url: string; auth: string }>();
    apiServer = createServer((req, res) => {
      received.resolve({
        method: req.method ?? "",
        url: req.url ?? "",
        auth: req.headers.authorization ?? "",
      });
      res.writeHead(204).end();
    });
    await new Promise<void>((resolve) => {
      const listener = apiServer;
      if (!listener) throw new Error("api server not constructed");
      listener.listen(0, "127.0.0.1", () => resolve());
    });
    const addr = apiServer.address();
    if (!addr || typeof addr === "string") throw new Error("api server failed to bind");
    vi.stubEnv("GITHUB_API_URL", `http://127.0.0.1:${addr.port}`);

    const tmp = makeTmpdir();
    server = await startGitAuthServer(tmp, { userAgent: "test-agent" });
    const code = server.register("ghs_revoke_forward_test");
    server.revoke(code);

    const replay = await fetch(`http://127.0.0.1:${server.port}/${code}`);
    expect(replay.status).toBe(409);

    // the tamper-trap revocation is fire-and-forget; await its arrival
    const revocation = await received.promise;
    expect(revocation.method).toBe("DELETE");
    expect(revocation.url).toBe("/installation/token");
    expect(revocation.auth).toBe("Bearer ghs_revoke_forward_test");

    // the trapped entry is consumed — a second replay is an opaque 404
    const second = await fetch(`http://127.0.0.1:${server.port}/${code}`);
    expect(second.status).toBe(404);
  });
});

describe("askpass script host check", () => {
  // asynchronous on purpose: the script fetches the token from the server in THIS
  // process, so a synchronous exec would block the event loop the server runs on.
  async function ask(
    scriptPath: string,
    prompt: string,
  ): Promise<{ status: number; stdout: string }> {
    try {
      const { stdout } = await promisify(execFile)(process.execPath, [scriptPath, prompt], {
        encoding: "utf8",
      });
      return { status: 0, stdout };
    } catch (err) {
      const e = err as { code: number; stdout: string };
      return { status: e.code, stdout: e.stdout };
    }
  }

  async function scriptFor(allowedHost?: string): Promise<string> {
    if (server) await server.close();
    server = await startGitAuthServer(makeTmpdir(), { userAgent: "test-agent" });
    const code = server.register("ghs_test_token_12345");
    return server.writeAskpassScript(code, allowedHost);
  }

  it("answers the username and password prompts for the expected https host", async () => {
    const script = await scriptFor("github.com");
    expect(await ask(script, "Username for 'https://github.com': ")).toEqual({
      status: 0,
      stdout: "x-access-token\n",
    });
    expect(await ask(script, "Password for 'https://x-access-token@github.com': ")).toEqual({
      status: 0,
      stdout: "ghs_test_token_12345\n",
    });
  });

  it("defaults to github.com, or the host of GITHUB_SERVER_URL", async () => {
    expect((await ask(await scriptFor(), "Password for 'https://x@github.com': ")).status).toBe(0);
    expect(
      (await ask(await scriptFor(), "Password for 'https://x@ghe.example.com': ")).status,
    ).toBe(1);
    vi.stubEnv("GITHUB_SERVER_URL", "https://ghe.example.com:8443");
    const script = await scriptFor();
    expect((await ask(script, "Password for 'https://x@ghe.example.com:8443': ")).status).toBe(0);
    expect((await ask(script, "Password for 'https://x@github.com': ")).status).toBe(1);
    vi.unstubAllEnvs();
  });

  it("refuses another host, a look-alike, http, and a prompt it cannot read", async () => {
    const script = await scriptFor("github.com");
    for (const prompt of [
      "Password for 'https://x-access-token@evil.example.com': ",
      "Password for 'https://x-access-token@github.com.evil.example.com': ",
      "Password for 'https://github.com@evil.example.com': ",
      "Password for 'http://x-access-token@github.com': ",
      "Username for 'https://evil.example.com': ",
      "Password: ",
      "",
    ]) {
      const result = await ask(script, prompt);
      expect(result.status, prompt).toBe(1);
      expect(result.stdout, prompt).not.toContain("ghs_test_token");
    }
  });

  it("refuses a prompt that quotes a second URL inside the first (a quote in the username)", async () => {
    // the old unanchored pattern took the FIRST quote-delimited URL it could parse, so the
    // inner `'https://github.com/zzz@evil.test` read as host github.com
    const script = await scriptFor("github.com");
    for (const prompt of [
      "Password for 'https://'https://github.com/zzz@evil.test': ",
      "Password for 'https://x'https://github.com@evil.test': ",
      "Password for 'https://'https://github.com/'@evil.test': ",
      "Password for 'https://github.com/zzz@evil.test': ",
      "Password for 'https://github.com\\@evil.test': ",
      "Password for 'https://github.com\t@evil.test': ",
      "Password for 'https://x@github.com@evil.test': ",
      "Password for 'https://x@github.com/some/path': ",
      "Password for 'https://x@github.com': trailing",
      "ignored Password for 'https://x@github.com': ",
      "Password for 'https://x@github.com' and 'https://evil.test': ",
    ]) {
      const result = await ask(script, prompt);
      expect(result.status, prompt).toBe(1);
      expect(result.stdout, prompt).not.toContain("ghs_test_token");
    }
  });

  it("refuses a prompt whose username holds a fragment or query delimiter that hides the real host", async () => {
    // the URL parser ends the authority at `#` or `?` and reads host github.com, while an
    // old git that prints the username unescaped is really talking to evil.test
    const script = await scriptFor("github.com");
    for (const prompt of [
      "Password for 'https://github.com#x@evil.test': ",
      "Password for 'https://github.com?x@evil.test': ",
      "Username for 'https://github.com#x@evil.test': ",
      "Password for 'https://x#@github.com@evil.test': ",
    ]) {
      const result = await ask(script, prompt);
      expect(result.status, prompt).toBe(1);
      expect(result.stdout, prompt).not.toContain("ghs_test_token");
    }
  });

  it("reads the host the way a URL does: the default port and the case do not matter", async () => {
    const script = await scriptFor("GitHub.com");
    for (const prompt of [
      "Password for 'https://x-access-token@github.com:443': ",
      "Password for 'https://x@GITHUB.COM': ",
      "Username for 'https://github.com:443': ",
    ]) {
      expect((await ask(script, prompt)).status, prompt).toBe(0);
    }
    // a different port is a different host
    expect((await ask(script, "Password for 'https://x@github.com:8443': ")).status).toBe(1);
    const ghes = await scriptFor("ghe.example.com:8443");
    expect((await ask(ghes, "Password for 'https://x@ghe.example.com:8443': ")).status).toBe(0);
    expect((await ask(ghes, "Password for 'https://x@ghe.example.com': ")).status).toBe(1);
  });

  it("does not touch the token server for a refused prompt, so no replay trap fires", async () => {
    const script = await scriptFor("github.com");
    await ask(script, "Password for 'https://x@evil.example.com': ");
    // the code is still active: asking for the right host afterwards still works
    expect((await ask(script, "Password for 'https://x@github.com': ")).status).toBe(0);
  });
});
