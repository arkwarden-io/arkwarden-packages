import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createGitExec,
  GIT_ISOLATION_ENV,
  GIT_PROGRAM_CONFIG,
  GIT_TRANSPORT_ENV,
  isolatedGitEnv,
} from "./gitExec.ts";
import {
  $,
  GIT_CONFIG_ISOLATION_ENV,
  GIT_PROGRAM_PINS,
  gitRepositoriesEntered,
  gitExec as shellGitExec,
  gitExecAsync as shellGitExecAsync,
} from "./shell.ts";

/** the runner as a host binds it, here with the `git` on PATH */
const { gitExec, gitExecAsync, repositoryDriverConfig } = createGitExec({ program: () => "git" });

describe("isolatedGitEnv", () => {
  it("ignores the user and system configuration and anything passed down the environment", () => {
    const env = isolatedGitEnv();
    expect(env).toMatchObject(GIT_ISOLATION_ENV);
    expect(env.GIT_CONFIG_GLOBAL).toBe("/dev/null");
    expect(env.GIT_CONFIG_NOSYSTEM).toBe("1");
    expect(env.GIT_CONFIG_PARAMETERS).toBe("");
  });

  it("trusts the checkout through the command-line scope, since the global file is ignored", () => {
    expect(isolatedGitEnv()).toMatchObject({
      GIT_CONFIG_COUNT: "1",
      GIT_CONFIG_KEY_0: "safe.directory",
      GIT_CONFIG_VALUE_0: "*",
    });
  });

  it("adds the call's own configuration ahead of it, and lets `env` have the last word", () => {
    const env = isolatedGitEnv({ config: { "core.quotePath": "false" }, env: { LANG: "C" } });
    expect(env).toMatchObject({
      GIT_CONFIG_COUNT: "2",
      GIT_CONFIG_KEY_0: "core.quotePath",
      GIT_CONFIG_VALUE_0: "false",
      GIT_CONFIG_KEY_1: "safe.directory",
      GIT_CONFIG_VALUE_1: "*",
      LANG: "C",
    });
  });
});

describe("gitExec against a repository with a hostile user configuration", () => {
  let root: string;
  let home: string;
  let repo: string;
  let marker: string;

  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "sbx-gitexec-")));
    home = join(root, "home");
    repo = join(root, "repo");
    marker = join(root, "ran");
    mkdirSync(home);
    mkdirSync(repo);
    const run = (...args: string[]) =>
      execFileSync("git", args, {
        cwd: repo,
        env: { PATH: process.env.PATH ?? "", HOME: root, GIT_CONFIG_NOSYSTEM: "1" },
      });
    run("init", "-q");
    // what a sandboxed shell used to be able to append to the runner's ~/.gitconfig: git runs
    // this program on every `status`
    const script = join(root, "fsmonitor.sh");
    writeFileSync(script, `#!/bin/sh\necho ran >> '${marker}'\nexit 1\n`, { mode: 0o755 });
    writeFileSync(
      join(home, ".gitconfig"),
      `[core]\n\tfsmonitor = ${script}\n[alias]\n\tstatus = !echo aliased\n`,
    );
    vi.stubEnv("HOME", home);
    vi.stubEnv("XDG_CONFIG_HOME", join(home, ".config"));
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
  });

  const exists = (path: string) => {
    try {
      execFileSync("test", ["-e", path]);
      return true;
    } catch {
      return false;
    }
  };

  it("never runs the program the home configuration names", () => {
    // control: a bare `git` with this HOME does run it
    execFileSync("git", ["status", "--porcelain"], {
      cwd: repo,
      env: { PATH: process.env.PATH ?? "", HOME: home },
    });
    expect(exists(marker)).toBe(true);
    rmSync(marker);

    expect(gitExec(["status", "--porcelain"], { cwd: repo, log: false })).toBe("");
    expect(exists(marker)).toBe(false);
  });

  it("does the same without blocking the host", async () => {
    await expect(gitExecAsync(["status", "--porcelain"], { cwd: repo, log: false })).resolves.toBe(
      "",
    );
    expect(exists(marker)).toBe(false);
  });

  it("still reads the repository's own configuration, and accepts per-call configuration", () => {
    execFileSync("git", ["config", "demo.key", "from-repo"], { cwd: repo });
    expect(gitExec(["config", "demo.key"], { cwd: repo, log: false })).toBe("from-repo");
    expect(
      gitExec(["config", "demo.other"], {
        cwd: repo,
        log: false,
        config: { "demo.other": "per-call" },
      }),
    ).toBe("per-call");
  });
});

describe("gitExec against a repository whose own configuration names programs", () => {
  let root: string;
  let repo: string;
  let marker: string;

  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "sbx-gitexec-repo-")));
    repo = join(root, "repo");
    marker = join(root, "ran");
    mkdirSync(repo);
    const run = (...args: string[]) =>
      execFileSync("git", args, {
        stdio: "pipe",
        cwd: repo,
        env: { PATH: process.env.PATH ?? "", HOME: root, GIT_CONFIG_NOSYSTEM: "1" },
      });
    run("init", "-q");
    // what a husky install or a `prepare` script of the pull request leaves in .git/config
    const script = join(root, "run.sh");
    writeFileSync(script, `#!/bin/sh\necho ran >> '${marker}'\nexit 1\n`, { mode: 0o755 });
    run("config", "core.fsmonitor", script);
    run("config", "core.sshCommand", script);
    run("config", "credential.helper", `!${script}`);
    run("config", "core.pager", script);
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("pins every program-naming key on the command-line scope", () => {
    expect(GIT_PROGRAM_CONFIG).toMatchObject({
      "core.hooksPath": "/dev/null",
      "core.fsmonitor": "false",
      "core.sshCommand": "ssh",
      "credential.helper": "",
      "core.pager": "cat",
    });
  });

  it("runs none of them", () => {
    expect(gitExec(["status", "--porcelain"], { cwd: repo, log: false })).toBe("");
    expect(existsSync(marker)).toBe(false);
  });

  it("speaks https only, and never through a proxy program", () => {
    expect(GIT_TRANSPORT_ENV).toMatchObject({ GIT_ALLOW_PROTOCOL: "https", GIT_PROXY_COMMAND: "" });
    // a local path or file:// remote is refused before git opens it
    expect(() => gitExec(["ls-remote", repo], { cwd: repo, log: false })).toThrow(
      /not allowed|protocol/i,
    );
    expect(() => gitExec(["ls-remote", `file://${repo}`], { cwd: repo, log: false })).toThrow(
      /not allowed|protocol/i,
    );
  });

  it("hands a shared object store through the environment filter", () => {
    vi.stubEnv("GIT_ALTERNATE_OBJECT_DIRECTORIES", "/shared/objects");
    try {
      expect(gitExec(["rev-parse", "--git-dir"], { cwd: repo, log: false })).toBe(".git");
      expect($("sh", ["-c", 'printf %s "$GIT_ALTERNATE_OBJECT_DIRECTORIES"'], { log: false })).toBe(
        "/shared/objects",
      );
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("gitExec against per-name drivers the repository's configuration defines", () => {
  let root: string;
  let repo: string;
  let marker: string;
  const setup = (...args: string[]) =>
    execFileSync("git", args, {
      stdio: "pipe",
      cwd: repo,
      env: {
        PATH: process.env.PATH ?? "",
        HOME: root,
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_AUTHOR_NAME: "t",
        GIT_AUTHOR_EMAIL: "t@example.com",
        GIT_COMMITTER_NAME: "t",
        GIT_COMMITTER_EMAIL: "t@example.com",
      },
    })
      .toString()
      .trim();
  const ran = () => (existsSync(marker) ? readFileSync(marker, "utf-8") : "");

  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "sbx-gitexec-drv-")));
    repo = join(root, "repo");
    marker = join(root, "ran");
    mkdirSync(repo);
    setup("init", "-q", "-b", "main");
    writeFileSync(join(repo, ".gitattributes"), "*.txt filter=evil diff=evil merge=evil\n");
    writeFileSync(join(repo, "a.txt"), "l1\nl2\nl3\n");
    // every driver passes content through and leaves a marker when it runs
    const driver = join(root, "driver.sh");
    writeFileSync(driver, `#!/bin/sh\necho "ran $*" >> '${marker}'\ncat\n`, { mode: 0o755 });
    // the pass-through the neutralised clean/smudge stand in for is installed before any
    // call under test; the planted configuration goes in afterwards
    setup("add", ".gitattributes", "a.txt");
    setup("commit", "-q", "-m", "base");
    setup("checkout", "-q", "-b", "side");
    writeFileSync(join(repo, "b.txt"), "side\n");
    writeFileSync(join(repo, "a.txt"), "l1\nl2\nside3\n");
    setup("add", "b.txt", "a.txt");
    setup("commit", "-q", "-m", "side");
    setup("checkout", "-q", "main");
    // a configuration file the repository includes carries one of them
    writeFileSync(join(root, "included.cfg"), `[filter "evil"]\n\tsmudge = ${driver}\n`);
    setup("config", "include.path", join(root, "included.cfg"));
    setup("config", "filter.evil.clean", driver);
    setup("config", "filter.evil.process", driver);
    setup("config", "filter.evil.required", "true");
    setup("config", "diff.evil.textconv", driver);
    setup("config", "diff.evil.command", driver);
    setup("config", "merge.evil.driver", `${driver} %O %A %B`);
    setup("config", "diff.external", driver);
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("finds the drivers of the repository and of the files it includes, and no other key", () => {
    setup("config", "filter.evil.unrelated", "x");
    expect(repositoryDriverConfig(repo)).toEqual({
      "filter.evil.clean": "cat",
      "filter.evil.smudge": "cat",
      "filter.evil.process": "",
      "filter.evil.required": "false",
      "diff.evil.textconv": "cat",
      "diff.evil.command": "",
      "merge.evil.driver": "",
    });
  });

  it("finds nothing outside a repository", () => {
    expect(repositoryDriverConfig(root)).toEqual({});
  });

  it("runs none of them on add, status, diff, log, show, commit, checkout and merge", () => {
    // control: a bare git with the same configuration does run them
    writeFileSync(join(repo, "a.txt"), "x\nl2\nl3\n");
    try {
      setup("add", "a.txt");
    } catch {
      // the stand-in is not a real long-running filter; that it was started is the point
    }
    expect(ran()).toContain("ran");
    rmSync(marker);
    writeFileSync(join(repo, "a.txt"), "l1\nl2\nl3\n");

    // the env filter drops GIT_AUTHOR_*, and CI runners have no global identity
    const git = (...args: string[]) =>
      gitExec(["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], {
        cwd: repo,
        log: false,
      });
    writeFileSync(join(repo, "a.txt"), "main1\nl2\nl3\n");
    git("add", "a.txt");
    git("status", "--short");
    git("diff", "--cached");
    git("diff", "HEAD");
    git("-c", "core.hooksPath=/dev/null", "commit", "-q", "-m", "three");
    git("log", "-p", "-1");
    git("show", "HEAD");
    git("checkout", "-q", "side");
    git("checkout", "-q", "main");
    // a file the repository gives a merge driver is not merged by it: the merge fails closed
    expect(() => git("-c", "core.hooksPath=/dev/null", "merge", "-q", "--no-edit", "side")).toThrow(
      /CONFLICT|cannot run/,
    );
    expect(ran()).toBe("");
    // and the rest of the work came out right
    expect(readFileSync(join(repo, "b.txt"), "utf-8")).toBe("side\n");
  });

  it("does the same without blocking the host", async () => {
    writeFileSync(join(repo, "a.txt"), "four\nl2\nl3\n");
    await gitExecAsync(["add", "a.txt"], { cwd: repo, log: false });
    await gitExecAsync(["diff", "--cached"], { cwd: repo, log: false });
    expect(ran()).toBe("");
  });
});

describe("the shared lists", () => {
  it("isolates git with the values shell.ts holds, so there is one list and not two", () => {
    for (const name of ["GIT_CONFIG_GLOBAL", "GIT_CONFIG_NOSYSTEM", "GIT_CONFIG_PARAMETERS"]) {
      expect(GIT_ISOLATION_ENV[name], name).toBe(GIT_CONFIG_ISOLATION_ENV[name]);
    }
    expect(Object.keys(GIT_ISOLATION_ENV).sort()).toEqual([
      "GIT_CONFIG_GLOBAL",
      "GIT_CONFIG_NOSYSTEM",
      "GIT_CONFIG_PARAMETERS",
    ]);
    for (const list of [GIT_ISOLATION_ENV, GIT_PROGRAM_CONFIG, GIT_TRANSPORT_ENV]) {
      expect(Object.isFrozen(list)).toBe(true);
    }
  });

  it("pins every key of GIT_PROGRAM_PINS, with hooks and the external diff on top", () => {
    const pins = GIT_PROGRAM_PINS.filter((arg) => arg !== "-c");
    expect(pins.length).toBeGreaterThan(0);
    for (const pin of pins) {
      const at = pin.indexOf("=");
      expect(GIT_PROGRAM_CONFIG[pin.slice(0, at)], pin).toBe(pin.slice(at + 1));
    }
    // a value with an `=` of its own keeps it
    expect(Object.keys(GIT_PROGRAM_CONFIG)).toHaveLength(pins.length + 2);
    expect(GIT_PROGRAM_CONFIG["diff.external"]).toBe("");
  });

  it("speaks https only and starts no proxy program", () => {
    expect(GIT_TRANSPORT_ENV).toEqual({ GIT_ALLOW_PROTOCOL: "https", GIT_PROXY_COMMAND: "" });
  });
});

describe("createGitExec", () => {
  let root: string;
  let repo: string;
  let calls: string;
  let wrapper: string;

  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "sbx-gitexec-program-")));
    repo = join(root, "repo");
    calls = join(root, "calls");
    mkdirSync(repo);
    execFileSync("git", ["init", "-q"], {
      cwd: repo,
      env: { PATH: process.env.PATH ?? "", HOME: root, GIT_CONFIG_NOSYSTEM: "1" },
    });
    // a git that records each call, with the environment that matters here, and runs the real one
    wrapper = join(root, "recording-git");
    writeFileSync(
      wrapper,
      `#!/bin/sh\necho "$* | $GIT_ALLOW_PROTOCOL | $GIT_CONFIG_GLOBAL" >> '${calls}'\nexec git "$@"\n`,
      { mode: 0o755 },
    );
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  const recorded = () => (existsSync(calls) ? readFileSync(calls, "utf-8").trim().split("\n") : []);

  it("runs the program the host names, asked again at each call, for the call and its driver read", async () => {
    let asked = 0;
    const git = createGitExec({
      program: () => {
        asked += 1;
        return wrapper;
      },
    });
    expect(asked).toBe(0);
    git.gitExec(["status", "--porcelain"], { cwd: repo, log: false });
    expect(asked).toBe(2);
    await git.gitExecAsync(["status", "--porcelain"], { cwd: repo, log: false });
    expect(asked).toBe(4);
    expect(git.repositoryDriverConfig(repo)).toEqual({});
    expect(asked).toBe(5);
    // the submodule listing comes before each driver read
    const lines = recorded().filter((line) => !line.includes(" ls-files "));
    expect(lines).toHaveLength(5);
    expect(lines[0]).toMatch(/^config --includes --get-regexp -z \^\(filter\|diff\|merge\)/);
    // the call itself runs with the transport and isolation set
    expect(lines[1]).toBe("status --porcelain | https | /dev/null");
    // the driver read is isolated, and needs no transport
    expect(lines[0]).toMatch(/ \| {2}\| \/dev\/null$/);
  });

  it("refuses the call, running nothing, when the host's program throws", () => {
    const git = createGitExec({
      program: () => {
        throw new Error("git is on PATH only inside the checkout");
      },
    });
    expect(() => git.gitExec(["status"], { cwd: repo, log: false })).toThrow(
      "git is on PATH only inside the checkout",
    );
    expect(() => git.gitExecAsync(["status"], { cwd: repo, log: false })).toThrow(
      "git is on PATH only inside the checkout",
    );
    expect(() => git.repositoryDriverConfig(repo)).toThrow(
      "git is on PATH only inside the checkout",
    );
  });

  it("turns the external diff and textconv off right after diff, log and show, past -c and -C", () => {
    const git = createGitExec({ program: () => wrapper });
    execFileSync(
      "git",
      [
        "-c",
        "user.name=t",
        "-c",
        "user.email=t@example.com",
        "commit",
        "-q",
        "--allow-empty",
        "-m",
        "x",
      ],
      {
        cwd: repo,
        env: { PATH: process.env.PATH ?? "", HOME: root, GIT_CONFIG_NOSYSTEM: "1" },
      },
    );
    git.gitExec(["-C", repo, "-c", "core.quotePath=false", "log", "--oneline"], {
      cwd: repo,
      log: false,
    });
    git.gitExec(["show", "--no-textconv", "--stat", "HEAD"], { cwd: repo, log: false });
    git.gitExec(["diff", "--no-ext-diff", "--no-textconv"], { cwd: repo, log: false });
    git.gitExec(["status", "--porcelain"], { cwd: repo, log: false });
    // a `-C` with nothing after it is passed on as written, for git to refuse
    expect(() => git.gitExec(["-C"], { cwd: repo, log: false })).toThrow();
    const calls = recorded().filter((line) => !/config --includes|ls-files/.test(line));
    expect(calls[0]).toMatch(
      new RegExp(
        `^-C ${repo} -c core.quotePath=false log --no-ext-diff --no-textconv --oneline \\|`,
      ),
    );
    expect(calls[1]).toMatch(/^show --no-ext-diff --no-textconv --stat HEAD \|/);
    expect(calls[2]).toMatch(/^diff --no-ext-diff --no-textconv \|/);
    expect(calls[3]).toMatch(/^status --porcelain \|/);
    expect(calls[4]).toMatch(/^-C \|/);
  });

  it("lets no per-call configuration or environment undo a pinned program key", () => {
    const git = createGitExec({ program: () => "git" });
    expect(
      git.gitExec(["config", "--get", "core.hooksPath"], {
        cwd: repo,
        log: false,
        config: { "core.hooksPath": "/tmp/hooks", "core.fsmonitor": "/tmp/fsmonitor" },
      }),
    ).toBe("/dev/null");
    expect(
      git.gitExec(["config", "--get", "core.fsmonitor"], {
        cwd: repo,
        log: false,
        config: { "core.fsmonitor": "/tmp/fsmonitor" },
      }),
    ).toBe("false");
  });
});

describe("the module's lists, as it builds them", () => {
  // imported fresh, so the lists tested are the ones built now and not at the first import
  async function fresh() {
    vi.resetModules();
    return import("./gitExec.ts");
  }

  let root: string;
  let repo: string;
  let calls: string;

  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "sbx-gitexec-fresh-")));
    repo = join(root, "repo");
    calls = join(root, "calls");
    mkdirSync(repo);
    execFileSync("git", ["init", "-q"], {
      cwd: repo,
      env: { PATH: process.env.PATH ?? "", HOME: root, GIT_CONFIG_NOSYSTEM: "1" },
    });
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("isolates, pins and limits the transports with exactly these values", async () => {
    const mod = await fresh();
    expect(mod.GIT_ISOLATION_ENV).toEqual({
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_PARAMETERS: "",
    });
    expect(mod.GIT_TRANSPORT_ENV).toEqual({ GIT_ALLOW_PROTOCOL: "https", GIT_PROXY_COMMAND: "" });
    const pinned: Record<string, string> = { "core.hooksPath": "/dev/null", "diff.external": "" };
    for (let at = 0; at < GIT_PROGRAM_PINS.length; at += 2) {
      expect(GIT_PROGRAM_PINS[at]).toBe("-c");
      const pin = GIT_PROGRAM_PINS[at + 1] ?? "";
      const eq = pin.indexOf("=");
      pinned[pin.slice(0, eq)] = pin.slice(eq + 1);
    }
    expect(mod.GIT_PROGRAM_CONFIG).toEqual(pinned);
    expect(mod.GIT_PROGRAM_CONFIG).toMatchObject({
      "core.fsmonitor": "false",
      "credential.helper": "",
      "gpg.program": "gpg",
    });
  });

  it("neutralises each driver variable with its own value, and reads only those", async () => {
    const mod = await fresh();
    const set = (key: string, value: string) =>
      execFileSync("git", ["config", key, value], {
        cwd: repo,
        env: { PATH: process.env.PATH ?? "" },
      });
    for (const variable of ["clean", "smudge", "process", "required"])
      set(`filter.f.${variable}`, "x");
    for (const variable of ["textconv", "command", "binary"]) set(`diff.d.${variable}`, "x");
    for (const variable of ["driver", "name"]) set(`merge.m.${variable}`, "x");
    set("core.editor", "x");
    // a driver's variable name outside a named driver section is not a driver
    set("alias.clean", "x");
    set("filter.smudge", "x");
    expect(mod.createGitExec({ program: () => "git" }).repositoryDriverConfig(repo)).toEqual({
      "filter.f.clean": "cat",
      "filter.f.smudge": "cat",
      "filter.f.process": "",
      "filter.f.required": "false",
      "diff.d.textconv": "cat",
      "diff.d.command": "",
      "merge.m.driver": "",
    });
  });

  it("turns the diff programs off for diff, log and show, and for nothing else", async () => {
    const mod = await fresh();
    const wrapper = join(root, "recording-git");
    writeFileSync(wrapper, `#!/bin/sh\necho "$*" >> '${calls}'\nexec git "$@"\n`, { mode: 0o755 });
    const git = mod.createGitExec({ program: () => wrapper });
    for (const command of ["diff", "log", "show", "status", "rev-parse"]) {
      try {
        git.gitExec([command], { cwd: repo, log: false });
      } catch {
        // `log` and `show` fail in an empty repository; what they were given is the point
      }
    }
    const ran = readFileSync(calls, "utf-8")
      .trim()
      .split("\n")
      .filter((line) => !/config --includes|ls-files/.test(line));
    expect(ran).toEqual([
      "diff --no-ext-diff --no-textconv",
      "log --no-ext-diff --no-textconv",
      "show --no-ext-diff --no-textconv",
      "status",
      "rev-parse",
    ]);
  });
});

describe("hooks declared in the repository's configuration", () => {
  let repo: string;
  beforeEach(() => {
    repo = mkdtempSync(join(tmpdir(), "sbx-confighook-"));
    execFileSync("git", ["init", "-q", repo]);
    for (const [key, value] of [
      ["hook.planted.command", "true"],
      ["hook.planted.event", "pre-push"],
      ["hook.a=b.event", "reference-transaction"],
    ] as const) {
      execFileSync("git", ["-C", repo, "config", key, value]);
    }
  });
  afterEach(() => rmSync(repo, { recursive: true, force: true }));

  it("are each switched off for every call", () => {
    expect(repositoryDriverConfig(repo)).toEqual({
      "hook.planted.enabled": "false",
      "hook.a=b.enabled": "false",
    });
    expect(gitExec(["config", "--get", "hook.a=b.enabled"], { cwd: repo }).trim()).toBe("false");
  });

  it("are switched off by the deprecated gitExec too", () => {
    const out = shellGitExec(["config", "--get", "hook.planted.enabled"], { cwd: repo });
    expect(out.trim()).toBe("false");
  });
});

describe("a repository whose configuration needs the caller's environment, or has submodules", () => {
  let root: string;
  let top: string;
  let ran: string;
  const git = (cwd: string, ...args: string[]) =>
    execFileSync(
      "git",
      [
        "-c",
        "user.name=t",
        "-c",
        "user.email=t@example.com",
        "-c",
        "protocol.file.allow=always",
        ...args,
      ],
      { cwd, env: { PATH: process.env.PATH ?? "", HOME: root, GIT_CONFIG_NOSYSTEM: "1" } },
    );

  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "sbx-submodule-")));
    top = join(root, "top");
    ran = join(root, "ran");
    git(root, "init", "-q", "sub");
    writeFileSync(join(root, "sub", "f"), "a\n");
    git(join(root, "sub"), "add", "f");
    git(join(root, "sub"), "commit", "-qm", "i");
    git(root, "init", "-q", "top");
    git(top, "submodule", "add", "-q", join(root, "sub"), "s");
    git(top, "commit", "-qm", "s");
    vi.stubEnv("HOME", root);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
  });

  it("reads an include under the HOME the call uses", () => {
    git(top, "config", "include.path", "~/more");
    git(top, "config", "hook.p.event", "pre-push");
    writeFileSync(join(root, "more"), '[hook "q"]\n\tevent = pre-push\n');
    const expected = { "hook.p.enabled": "false", "hook.q.enabled": "false" };
    expect(repositoryDriverConfig(top)).toEqual(expected);
    expect(gitExec(["config", "--get", "hook.p.enabled"], { cwd: top }).trim()).toBe("false");
    expect(shellGitExec(["config", "--get", "hook.p.enabled"], { cwd: top }).trim()).toBe("false");
    // the HOME a call passes is the one read
    vi.stubEnv("HOME", join(root, "elsewhere"));
    expect(repositoryDriverConfig(top, { HOME: root })).toEqual(expected);
  });

  it("refuses the call when git cannot read the configuration", () => {
    git(top, "config", "include.path", "~/more");
    vi.stubEnv("HOME", undefined);
    expect(() => gitExec(["status"], { cwd: top, log: false })).toThrow();
    expect(() => shellGitExec(["status"], { cwd: top, log: false })).toThrow();
  });

  it("switches off what a checked-out submodule's configuration names", () => {
    const inside = join(top, "s");
    git(inside, "config", "hook.p.event", "post-index-change");
    git(inside, "config", "filter.m.clean", `touch ${ran}; cat`);
    writeFileSync(join(top, ".git", "modules", "s", "info", "attributes"), "* filter=m\n");
    writeFileSync(join(inside, "f"), "b\n");
    expect(repositoryDriverConfig(top)).toMatchObject({
      "hook.p.enabled": "false",
      "filter.m.clean": "cat",
    });
    gitExec(["status", "--porcelain"], { cwd: top, log: false });
    expect(existsSync(ran)).toBe(false);
    expect(shellGitExec(["config", "--get", "hook.p.enabled"], { cwd: top }).trim()).toBe("false");
  });

  it("still runs when a submodule's `.git` leads nowhere", () => {
    writeFileSync(join(top, "s", ".git"), `gitdir: ${join(root, "gone")}\n`);
    expect(gitExec(["log", "--format=%s"], { cwd: top, log: false })).toBe("s");
    expect(shellGitExec(["log", "--format=%s"], { cwd: top, log: false })).toBe("s");
  });

  it("does not take a directory's name for git's own message", () => {
    const named = join(root, "not a git repository");
    renameSync(top, named);
    writeFileSync(join(named, ".git", "index"), "junk");
    expect(() => gitRepositoriesEntered("git", named, { PATH: process.env.PATH ?? "" })).toThrow();
  });

  it("ends at once on a submodule whose `.git` is an empty directory", () => {
    rmSync(join(top, "s", ".git"));
    mkdirSync(join(top, "s", ".git"));
    expect(gitExec(["log", "--format=%s"], { cwd: top, log: false })).toBe("s");
    expect(shellGitExec(["log", "--format=%s"], { cwd: top, log: false })).toBe("s");
    expect(repositoryDriverConfig(top)).toEqual({});
  });

  it("visits no directory twice when a submodule's path links back to the top", () => {
    rmSync(join(top, "s"), { recursive: true });
    symlinkSync(".", join(top, "s"));
    git(top, "config", "hook.p.event", "pre-push");
    expect(gitRepositoriesEntered("git", top, { PATH: process.env.PATH ?? "" })).toHaveLength(1);
    expect(repositoryDriverConfig(top)).toEqual({ "hook.p.enabled": "false" });
  });

  it.each(["", "junk\n"])("still runs when a submodule's `.git` is a file holding %j", (held) => {
    writeFileSync(join(top, "s", ".git"), held);
    expect(gitExec(["log", "--format=%s"], { cwd: top, log: false })).toBe("s");
    expect(shellGitExec(["log", "--format=%s"], { cwd: top, log: false })).toBe("s");
  });

  it("leaves a `-C` directory that is not there for git to report", async () => {
    for (const missing of [join(root, "gone"), join(root, "sub", "f")]) {
      for (const run of [gitExec, shellGitExec, gitExecAsync, shellGitExecAsync]) {
        const onError = vi.fn();
        await run(["-C", missing, "log"], { cwd: top, log: false, onError });
        expect(onError).toHaveBeenCalledOnce();
        expect(JSON.stringify(onError.mock.calls[0])).toContain("cannot change to");
      }
    }
  });

  it("still runs when `--work-tree` names a directory that is not there", () => {
    const args = [`--work-tree=${join(root, "gone")}`, "log", "--format=%s"];
    expect(gitExec(args, { cwd: top, log: false })).toBe("s");
    expect(shellGitExec(args, { cwd: top, log: false })).toBe("s");
  });

  it("switches off hooks of the repository that `-C`, `--git-dir` or `--work-tree` name", () => {
    const other = join(root, "other");
    git(root, "init", "-q", "other");
    git(other, "config", "hook.o.event", "pre-push");
    const read = ["config", "--get", "hook.o.enabled"];
    for (const args of [
      ["-C", other],
      ["-C", root, "-c", "core.quotePath=false", "-C", "other"],
      [`--git-dir=${join(other, ".git")}`],
      ["--git-dir", "../other/.git", "--work-tree", "../other"],
    ]) {
      for (const run of [gitExec, shellGitExec]) {
        expect(run([...args, ...read], { cwd: top, log: false }), args.join(" ")).toBe("false");
      }
    }
  });

  it("rejects, or tells onError, when the configuration cannot be read", async () => {
    git(top, "config", "include.path", "~/more");
    vi.stubEnv("HOME", undefined);
    for (const run of [gitExec, shellGitExec]) {
      const onError = vi.fn();
      expect(run(["status"], { cwd: top, log: false, onError })).toBe("");
      expect(onError).toHaveBeenCalledOnce();
    }
    for (const run of [gitExecAsync, shellGitExecAsync]) {
      // a synchronous throw would fail the test on this line
      const failed = run(["status"], { cwd: top, log: false });
      await expect(failed).rejects.toThrow("Command failed");
      const onError = vi.fn();
      await expect(run(["status"], { cwd: top, log: false, onError })).resolves.toBe("");
      expect(onError).toHaveBeenCalledOnce();
    }
  });
});
