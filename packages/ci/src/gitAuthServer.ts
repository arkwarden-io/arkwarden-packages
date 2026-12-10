/**
 * ASKPASS-based git authentication server.
 *
 * serves tokens via a localhost HTTP server with per-$git()-call UUID codes.
 * each $git() call gets a unique askpass script with the port+code baked in.
 * the token never appears in subprocess env — only the script file path.
 *
 * lifetime: the code is valid for as long as the $git() invocation is
 * running. multiple askpass calls within one invocation (e.g. git's own
 * fetch/push + a git-lfs pre-push hook that also authenticates) all
 * succeed. $git() calls revoke(code) in finally; subsequent requests for
 * a revoked code trigger immediate token revocation via the GitHub API
 * as a tamper-evidence precaution (an agent replaying the code after the
 * legitimate window has closed is the realistic attack we still catch).
 */

import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { log } from "@arkwarden/core/logger";

type CodeState = "active" | "revoked";

type CodeEntry = {
  token: string;
  state: CodeState;
  // only present once the entry is revoked — bounds the replay-trap window.
  // active entries have no timer because $git() can take arbitrarily long
  // (large LFS pushes, slow networks, `activityTimeout: 0` on the spawn);
  // any wall-clock TTL here would re-introduce the original LFS bug at
  // a different boundary. revoke() is the only way out for an active code.
  timeout?: NodeJS.Timeout;
};

const REVOKED_TRAP_MS = 60_000;

/**
 * Name prefix of the private directory the server makes under the `tmpdir` it is given and
 * keeps its askpass scripts in. A script carries the port and the live code, so whoever reads
 * it while a `$git()` call runs can fetch the token. The directory is mode 0700, which keeps
 * other users out but not the agent, which runs as the same user. What does is a native-tool
 * read and write deny on this prefix (`harnessPrivateDirDenyClaude` in `@arkwarden/sandbox`),
 * and a `tmpdir` that is not the agent's own HOME.
 */
export const ASKPASS_DIR_PREFIX = "askpass-";

export type GitAuthServer = {
  port: number;
  /** The private directory the scripts are written to; removed by `close()`. */
  scriptDir: string;
  register: (token: string) => string;
  revoke: (code: string) => void;
  /**
   * `allowedHost` is the only host (with its port, when it is not the default) the script
   * will answer for, and only over https. It defaults to the host of `GITHUB_SERVER_URL`,
   * or `github.com`. Any other prompt exits 1 without fetching the token.
   */
  writeAskpassScript: (code: string, allowedHost?: string) => string;
  close: () => Promise<void>;
  [Symbol.asyncDispose]: () => Promise<void>;
};

/**
 * The one host the askpass script serves when the caller names none: the host (with a
 * non-default port) of `GITHUB_SERVER_URL`, which is how a GitHub Enterprise Server run is
 * told apart, or `github.com`.
 */
export function defaultGitHost(): string {
  const raw = process.env.GITHUB_SERVER_URL;
  if (raw) {
    try {
      return new URL(raw).host;
    } catch {
      // an unparseable value falls back to public GitHub rather than to "any host"
    }
  }
  return "github.com";
}

function revokeGitHubToken(token: string, userAgent: string): void {
  // honor GITHUB_API_URL so the tamper-trap revocation also works on GitHub
  // Enterprise Server (where the API host is not api.github.com); falls back to
  // public GitHub otherwise.
  const apiBase = process.env.GITHUB_API_URL || "https://api.github.com";
  fetch(`${apiBase}/installation/token`, {
    method: "DELETE",
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "User-Agent": userAgent,
    },
    // best-effort revocation, but still bound it: a hung socket must not keep
    // the process alive past teardown.
    signal: AbortSignal.timeout(10_000),
  }).then(
    (r) => log.info(`token revocation response: ${r.status}`),
    () => log.warning("token revocation request failed"),
  );
}

type GitAuthServerOptions = {
  /**
   * `User-Agent` for the tamper-trap token revocation call.
   *
   * Required rather than defaulted: the value identifies the calling product to
   * GitHub, and a shared package guessing it would attribute one product's
   * revocations to another.
   */
  userAgent: string;
};

export async function startGitAuthServer(
  tmpdir: string,
  options: GitAuthServerOptions,
): Promise<GitAuthServer> {
  const codes = new Map<string, CodeEntry>();
  // created before the listener, so a failure to make it leaves nothing running
  const scriptDir = mkdtempSync(join(tmpdir, ASKPASS_DIR_PREFIX));

  const server = createServer((req, res) => {
    if (req.method !== "GET") {
      res.writeHead(405).end();
      return;
    }

    const code = req.url?.slice(1);
    if (!code) {
      res.writeHead(400).end();
      return;
    }

    const entry = codes.get(code);
    if (!entry) {
      res.writeHead(404).end();
      return;
    }

    if (entry.state === "active") {
      // legitimate caller (git, git-lfs, or any subprocess of the running
      // $git() call). hand back the token without consuming the code —
      // revoke() in $git's finally is what closes the window.
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.end(entry.token);
      return;
    }

    // request for a revoked code — the $git() window has closed, so this
    // is an agent replaying the code. revoke the token as a precaution.
    log.info("askpass code used after revoke — revoking token");
    revokeGitHubToken(entry.token, options.userAgent);
    if (entry.timeout) clearTimeout(entry.timeout);
    codes.delete(code);
    res.writeHead(409, { "Content-Type": "text/plain" });
    res.end("compromised");
  });

  try {
    await new Promise<void>((resolve, reject) => {
      server.on("error", reject);
      server.listen(0, "127.0.0.1", () => resolve());
    });
  } catch (err) {
    rmSync(scriptDir, { recursive: true, force: true });
    throw err;
  }

  const rawAddr = server.address();
  if (!rawAddr || typeof rawAddr === "string") {
    rmSync(scriptDir, { recursive: true, force: true });
    server.close();
    throw new Error("git auth server failed to bind");
  }
  const port = rawAddr.port;

  log.debug(`git auth server listening on 127.0.0.1:${port}`);

  function register(token: string): string {
    const code = randomUUID();
    codes.set(code, { token, state: "active" });
    return code;
  }

  function revoke(code: string): void {
    const entry = codes.get(code);
    if (!entry) return;
    entry.state = "revoked";
    // keep the entry around briefly so a replay attempt trips the trap
    // (token revocation) instead of returning an opaque 404.
    entry.timeout = setTimeout(() => codes.delete(code), REVOKED_TRAP_MS);
    entry.timeout.unref();
  }

  function writeAskpassScript(code: string, allowedHost?: string): string {
    // compared the way the script compares the prompt's host: through the URL parser, so
    // `:443` on https is the same host as none, and case does not matter
    const wanted = (allowedHost ?? defaultGitHost()).toLowerCase();
    let host = wanted;
    try {
      host = new URL(`https://${wanted}`).host;
    } catch {
      // an unparseable host stays as written and matches nothing git can print
    }
    const scriptId = randomUUID();
    const scriptName = `askpass-${scriptId}.js`;
    const scriptPath = join(scriptDir, scriptName);

    // standalone node script — no project dependencies.
    // git invokes this once per credential prompt — separate process spawn
    // per prompt: one for "Username for ...", one for "Password for ...".
    // sibling subprocesses (git-lfs pre-push, custom auth-bound hooks)
    // invoke it independently for their own auth, also one spawn per prompt.
    // all succeed as long as the parent $git() is still running, which is
    // why neither the script nor the code is single-use. cleanup happens
    // in $git()'s finally.
    // 409 = code was already revoked by $git()'s finally (replay attempt).
    //
    // the prompt names the URL git is talking to ("Password for 'https://user@host':").
    // the script answers only when that is https and the expected host, because the
    // remote, an `insteadOf` rule or a redirect can all point git somewhere else, and the
    // prompt is the one place the real destination is visible.
    //
    // the whole prompt is matched, anchored at both ends, and what sits between the first
    // quote after "for " and the LAST quote is the URL: a quote inside a username can not end
    // it early and start a second, innocent-looking URL. The URL must then be exactly
    // https://[userinfo@]host[:port] with a plain host name (no path, which git only prints with useHttpPath, and no
    // "/" or "@" before the host that an old git, which does not percent-encode the username,
    // would let a crafted username smuggle in, no backslash, which the URL parser reads as
    // a slash, and no "#" or "?", which the URL parser reads as the end of the authority, so
    // "github.com#x@evil.test" would parse as host github.com while git dials evil.test) and is parsed by the URL parser, which also
    // normalizes the port and the case.
    const content = [
      `#!/usr/bin/env node`,
      `var a=process.argv[2]||"";`,
      `var H=${JSON.stringify(host)};`,
      `var ok=false;`,
      `var m=/^(?:Username|Password) for '(https:\\/\\/(?:[^@#?\\/\\\\\\s]*@)?[A-Za-z0-9.:\\[\\]-]+)': ?$/i.exec(a);`,
      `if(m){try{ok=new URL(m[1]).host===H}catch(e){}}`,
      `if(!ok){`,
      `process.stderr.write("askpass: refusing credentials for a prompt that is not https://"+H+"\\n");process.exit(1)}`,
      `if(/^Username/i.test(a)){process.stdout.write("x-access-token\\n")}`,
      `else{var h=require("http");`,
      `h.get("http://127.0.0.1:${port}/${code}",function(r){`,
      `if(r.statusCode===409){process.stderr.write("askpass-compromised\\n");process.exit(1)}`,
      `if(r.statusCode!==200){process.exit(1)}`,
      `var d="";r.on("data",function(c){d+=c});`,
      `r.on("end",function(){process.stdout.write(d+"\\n")})`,
      `}).on("error",function(){process.exit(1)})}`,
    ].join("\n");

    // exclusive: a path somebody planted first is an error, not a script we then run
    writeFileSync(scriptPath, content, { mode: 0o700, flag: "wx" });
    return scriptPath;
  }

  async function close(): Promise<void> {
    for (const entry of codes.values()) {
      if (entry.timeout) clearTimeout(entry.timeout);
    }
    codes.clear();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    rmSync(scriptDir, { recursive: true, force: true });
    log.debug("git auth server closed");
  }

  return {
    port,
    scriptDir,
    register,
    revoke,
    writeAskpassScript,
    close,
    [Symbol.asyncDispose]: close,
  };
}
