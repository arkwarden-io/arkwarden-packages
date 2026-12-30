import { spawnSync } from "node:child_process";
import {
  chmodSync,
  closeSync,
  constants,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { RUNNER_HOME_READ_TARGETS } from "./nativeFsDenies.ts";
import {
  actionRootDirs,
  hideCommands,
  homeSealCommands,
  linkedToolDirs,
  mkdirWithin,
  prepareHarnessSeal,
  privateHomeCommands,
  reenterCommand,
  sealCommands,
  shSingleQuote,
  tempDirPathEntries,
  toolInstallDirs,
  within,
  writablePathDirs,
  writeHarnessFile,
  writeToolOutputFile,
} from "./seal.ts";

const MOUNT = "/usr/bin/mount";

describe("shSingleQuote", () => {
  it("wraps a token and closes, escapes and reopens around an embedded quote", () => {
    expect(shSingleQuote("/a b")).toBe("'/a b'");
    expect(shSingleQuote("it's")).toBe("'it'\\''s'");
  });
});

describe("sealCommands", () => {
  it("is empty when there is nothing to seal", () => {
    expect(sealCommands([], MOUNT)).toBe("");
    expect(sealCommands(["relative/path"], MOUNT)).toBe("");
  });

  it("binds every ancestor onto itself recursively, shallowest first and once each, then seals the assets", () => {
    const script = sealCommands(
      ["/home/runner/work/_temp/iw/host-gate.mjs", "/home/runner/work/repo/.git"],
      MOUNT,
    );
    const rbinds = [...script.matchAll(/--rbind '([^']+)' '\1'/g)].map((m) => m[1]);
    expect(rbinds).toEqual([
      "/home",
      "/home/runner",
      "/home/runner/work",
      "/home/runner/work/_temp",
      "/home/runner/work/repo",
      "/home/runner/work/_temp/iw",
    ]);
    // a directory is never bound twice, and `/` itself is not an ancestor worth binding
    expect(new Set(rbinds).size).toBe(rbinds.length);
    expect(rbinds).not.toContain("/");
    // every ancestor is bound before the first asset is made read-only
    const firstAsset = script.indexOf("--bind '/home/runner/work/_temp/iw/host-gate.mjs'");
    const lastAncestor = script.lastIndexOf("--rbind");
    expect(lastAncestor).toBeLessThan(firstAsset);
    // each asset is bound onto itself and remounted read-only
    for (const asset of [
      "/home/runner/work/_temp/iw/host-gate.mjs",
      "/home/runner/work/repo/.git",
    ]) {
      expect(script).toContain(`'${MOUNT}' --bind '${asset}' '${asset}'`);
      expect(script).toContain(`'${MOUNT}' -o remount,bind,ro '${asset}'`);
    }
  });

  it("guards each step on the path existing and silences it, like the rest of the mount setup", () => {
    const script = sealCommands(["/work/repo/.git"], MOUNT);
    expect(script).toContain("[ -d '/work' ] && ");
    expect(script).toContain("[ -e '/work/repo/.git' ] && ");
    expect(script).toContain("2>/dev/null");
  });

  it("quotes a path with a quote or a space in it", () => {
    const script = sealCommands(["/work/it's repo/.git"], MOUNT);
    expect(script).toContain("'/work/it'\\''s repo/.git'");
    expect(script).toContain("'/work/it'\\''s repo'");
  });

  it("runs the mount program it was given, quoted, and no other", () => {
    const script = sealCommands(["/a/b"], "/opt/odd dir/mount");
    expect(script).toContain("'/opt/odd dir/mount' --rbind '/a' '/a'");
    expect(script).not.toMatch(/(^|[^/'])mount --/);
  });
});

describe("the seal check", () => {
  it("ends the launch, naming the path, when a sealed path that exists is still writable", () => {
    const script = sealCommands(["/work/repo/.git"], MOUNT);
    expect(script).toContain("[ ! -e '/work/repo/.git' ] || [ ! -w '/work/repo/.git' ] ||");
    expect(script).toContain(
      "echo 'the sandbox could not make /work/repo/.git read-only, so the shell was not started' >&2; exit 125",
    );
    // after the last seal, so it judges the finished mounts
    expect(script.lastIndexOf("remount,bind,ro")).toBeLessThan(script.indexOf("[ ! -w "));
  });

  it("checks every asset, once", () => {
    const script = sealCommands(["/a/b", "/a/c", "/a/b"], MOUNT);
    expect(script.match(/\[ ! -w /g)).toHaveLength(2);
  });
});

describe("reenterCommand", () => {
  it("changes into the directory by its quoted path and ends the launch when it cannot", () => {
    expect(reenterCommand("/work/it's repo")).toBe(
      "cd -- '/work/it'\\''s repo' || { echo 'the sandbox could not enter /work/it'\\''s repo after sealing it, so the shell was not started' >&2; exit 125; };",
    );
  });
});

describe("homeSealCommands", () => {
  const exists = () => true;

  it("makes the home read-only, then the workspaces inside it writable again, then checks", () => {
    const script = homeSealCommands(
      "/home/runner",
      ["/home/runner/work/repo/repo", "/home/runner/work/_temp"],
      MOUNT,
      {},
      exists,
    );
    const at = (needle: string) => script.indexOf(needle);
    expect(at(`'${MOUNT}' --rbind '/home/runner' '/home/runner'`)).toBe(0);
    expect(at(`'${MOUNT}' -o remount,bind,ro '/home/runner'`)).toBeGreaterThan(0);
    for (const ws of ["/home/runner/work/_temp", "/home/runner/work/repo/repo"]) {
      expect(at(`'${MOUNT}' --rbind '${ws}' '${ws}'`)).toBeGreaterThan(
        at("remount,bind,ro '/home/runner'"),
      );
      expect(script).toContain(`'${MOUNT}' -o remount,bind,rw '${ws}'`);
    }
    expect(script).toContain("[ ! -w '/home/runner' ]");
    expect(script).toContain("exit 125");
  });

  it("covers the credential directories and files under the home so the shell cannot read them", () => {
    const script = homeSealCommands("/home/runner", ["/home/runner/work/repo"], MOUNT, {}, exists);
    for (const dir of [
      ".config",
      ".aws",
      ".azure",
      ".docker",
      ".kube",
      ".ssh",
      ".gnupg",
      ".terraform.d",
      ".nuget/NuGet",
    ]) {
      expect(script).toContain(
        `[ ! -d '/home/runner/${dir}' ] || '${MOUNT}' -t tmpfs -o ro tmpfs '/home/runner/${dir}'`,
      );
    }
    for (const file of [
      ".netrc",
      ".npmrc",
      ".pypirc",
      ".git-credentials",
      ".terraformrc",
      ".pip/pip.conf",
      ".wgetrc",
      ".curlrc",
      ".gemrc",
      ".gem/credentials",
      ".local/share/gem/credentials",
    ]) {
      expect(script).toContain(
        `[ ! -f '/home/runner/${file}' ] || '${MOUNT}' --bind /dev/null '/home/runner/${file}'`,
      );
    }
    // after the home is read-only, so the covers sit on top of it
    expect(script.indexOf("-t tmpfs")).toBeGreaterThan(
      script.indexOf("remount,bind,ro '/home/runner'"),
    );
    // one that cannot be covered ends the launch
    expect(script).toContain("so the shell was not started");
  });

  // The native-read deny list and the shell's home cover are two views of the same set of
  // credentials; this keeps the cover a superset of the deny list, so a file added to one cannot
  // be left readable by the other.
  it("covers every credential path the native-read deny list names, with no host naming any", () => {
    const script = homeSealCommands("/home/runner", ["/home/runner/work/repo"], MOUNT, {}, exists);
    const covered = new Set(
      [...script.matchAll(/\[ ! -[df] '\/home\/runner\/([^']+)' \]/g)].map((m) => m[1]),
    );
    expect(RUNNER_HOME_READ_TARGETS.length).toBeGreaterThan(0);
    for (const target of RUNNER_HOME_READ_TARGETS) {
      // the literal leading path: the part before the first component holding a glob character
      const literal: string[] = [];
      for (const part of target.split("/")) {
        if (/[*?[\]{}]/.test(part)) break;
        literal.push(part);
      }
      const prefixes = literal.map((_, i) => literal.slice(0, i + 1).join("/"));
      expect(
        prefixes.some((p) => covered.has(p)),
        `\`${target}\` is read-denied for the native tools but not covered for the shell`,
      ).toBe(true);
    }
  });

  it("covers Terraform's credential directory and CLI config with no host naming them", () => {
    const script = homeSealCommands("/home/runner", ["/home/runner/work/repo"], MOUNT, {}, exists);
    expect(script).toContain(
      `[ ! -d '/home/runner/.terraform.d' ] || '${MOUNT}' -t tmpfs -o ro tmpfs '/home/runner/.terraform.d' 2>/dev/null || { echo 'the sandbox could not hide /home/runner/.terraform.d from the shell, so the shell was not started' >&2; exit 125; };`,
    );
    expect(script).toContain(
      `[ ! -f '/home/runner/.terraformrc' ] || '${MOUNT}' --bind /dev/null '/home/runner/.terraformrc' 2>/dev/null || { echo 'the sandbox could not hide /home/runner/.terraformrc from the shell, so the shell was not started' >&2; exit 125; };`,
    );
  });

  it("covers the host's own credential directories and files exactly as it covers its own", () => {
    const host = {
      dirs: [".tool.d", ".tool/state", ".aws", ".terraform.d", ".tool.d"],
      files: [".toolrc", ".npmrc", ".terraformrc", ".toolrc"],
    };
    const script = homeSealCommands(
      "/home/runner",
      ["/home/runner/work/repo"],
      MOUNT,
      host,
      exists,
    );
    const builtIn = homeSealCommands("/home/runner", ["/home/runner/work/repo"], MOUNT, {}, exists);
    for (const dir of [".tool.d", ".tool/state"]) {
      expect(script).toContain(
        `[ ! -d '/home/runner/${dir}' ] || '${MOUNT}' -t tmpfs -o ro tmpfs '/home/runner/${dir}' 2>/dev/null || { echo 'the sandbox could not hide /home/runner/${dir} from the shell, so the shell was not started' >&2; exit 125; };`,
      );
    }
    expect(script).toContain(
      `[ ! -f '/home/runner/.toolrc' ] || '${MOUNT}' --bind /dev/null '/home/runner/.toolrc' 2>/dev/null || { echo 'the sandbox could not hide /home/runner/.toolrc from the shell, so the shell was not started' >&2; exit 125; };`,
    );
    // the built-in covers are all still there, in front, and a repeated name is covered once
    expect(script.startsWith(builtIn)).toBe(true);
    for (const once of [
      "tmpfs '/home/runner/.aws'",
      "tmpfs '/home/runner/.terraform.d'",
      "tmpfs '/home/runner/.tool.d'",
      "/dev/null '/home/runner/.npmrc'",
      "/dev/null '/home/runner/.terraformrc'",
      "/dev/null '/home/runner/.toolrc'",
    ]) {
      expect(script.split(once), once).toHaveLength(2);
    }
    // a host's directory is covered as a directory and its file as a file, never the other way
    expect(script).not.toContain("--bind /dev/null '/home/runner/.tool.d'");
    expect(script).not.toContain("tmpfs -o ro tmpfs '/home/runner/.toolrc'");
  });

  it("does not cover a host's credential path that holds or contains a workspace", () => {
    const script = homeSealCommands(
      "/home/runner",
      ["/home/runner/.tool/work", "/home/runner/.secrets"],
      MOUNT,
      { dirs: [".tool", ".secrets/inner"], files: [".toolrc"] },
      exists,
    );
    expect(script).not.toContain("tmpfs -o ro tmpfs '/home/runner/.tool'");
    expect(script).not.toContain("tmpfs -o ro tmpfs '/home/runner/.secrets/inner'");
    expect(script).toContain("--bind /dev/null '/home/runner/.toolrc'");
  });

  it("refuses a host's name that is not a path inside the home, whatever the home", () => {
    for (const name of ["", ".", "..", "../x", "a/../../x", "/etc/passwd"]) {
      for (const host of [{ dirs: [name] }, { files: [name] }]) {
        for (const home of ["/home/runner", undefined]) {
          expect(() => homeSealCommands(home, [], MOUNT, host, exists), name).toThrow(
            `the sandbox host's home credential path ${JSON.stringify(name)} is not a path inside the home`,
          );
        }
      }
    }
    // a name that normalises inside the home is taken as written
    expect(
      homeSealCommands("/home/runner", [], MOUNT, { files: ["a/../.toolrc"] }, exists),
    ).toContain("--bind /dev/null '/home/runner/.toolrc'");
  });

  it("covers a host's file named with a trailing slash, which `[ -f ]` would never match", () => {
    const home = mkdtempSync(join(tmpdir(), "sbx-home-slash-"));
    try {
      writeFileSync(join(home, ".toolrc"), "token");
      mkdirSync(join(home, ".tool.d"));
      // a stand-in for mount: records what it was asked to cover, and succeeds
      const log = join(home, "mounts.log");
      const mount = join(home, "mount.sh");
      writeFileSync(mount, `#!/bin/sh\necho "$@" >> '${log}'\n`, { mode: 0o755 });
      const script = homeSealCommands(
        home,
        [],
        mount,
        { dirs: [".tool.d/", ".ssh//"], files: [".toolrc/", "./.toolrc//"] },
        exists,
      );
      const file = join(home, ".toolrc");
      const dir = join(home, ".tool.d");
      // each is covered once, by its own name, and a built-in name is not covered twice
      expect(script.split(`--bind /dev/null '${file}'`)).toHaveLength(2);
      expect(script.split(`tmpfs '${dir}'`)).toHaveLength(2);
      expect(script.split(`tmpfs '${join(home, ".ssh")}'`)).toHaveLength(2);
      expect(script).not.toContain(`${file}/`);
      // and the guard in front of the file's cover really lets the cover run
      const at = script.indexOf(`[ ! -f '${file}' ]`);
      expect(at).toBeGreaterThanOrEqual(0);
      const cover = script.slice(at, script.indexOf("exit 125; };", at) + "exit 125; };".length);
      const run = spawnSync("bash", ["-c", cover], { encoding: "utf8" });
      expect(run.status).toBe(0);
      expect(readFileSync(log, "utf8")).toContain(`--bind /dev/null ${file}`);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  it("does not cover a credential path that holds or contains a workspace", () => {
    const script = homeSealCommands(
      "/home/runner",
      ["/home/runner/.config/work", "/home/runner/.ssh"],
      MOUNT,
      {},
      exists,
    );
    expect(script).not.toContain("tmpfs -o ro tmpfs '/home/runner/.config'");
    expect(script).not.toContain("tmpfs -o ro tmpfs '/home/runner/.ssh'");
    expect(script).toContain("tmpfs -o ro tmpfs '/home/runner/.aws'");
  });

  it("leaves a workspace outside the home alone", () => {
    const script = homeSealCommands("/home/runner", ["/github/workspace"], MOUNT, {}, exists);
    expect(script).not.toContain("/github/workspace");
    expect(script).not.toContain("remount,bind,rw");
  });

  it("does nothing for a home that is unset, relative, `/`, missing, or itself a workspace", () => {
    expect(homeSealCommands(undefined, [], MOUNT, {}, exists)).toBe("");
    expect(homeSealCommands("", [], MOUNT, {}, exists)).toBe("");
    expect(homeSealCommands("home/runner", [], MOUNT, {}, exists)).toBe("");
    expect(homeSealCommands("/", [], MOUNT, {}, exists)).toBe("");
    expect(homeSealCommands("/home/runner", [], MOUNT, {}, () => false)).toBe("");
    expect(homeSealCommands("/home/runner/", ["/home/runner"], MOUNT, {}, exists)).toBe("");
  });

  it("accepts a trailing slash on the home", () => {
    expect(homeSealCommands("/home/runner/", [], MOUNT, {}, exists)).toContain(
      `--rbind '/home/runner' '/home/runner'`,
    );
  });
});

describe("toolInstallDirs", () => {
  let root: string;
  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "sbx-pipx-")));
  });
  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("names the pipx venv and shim directories that exist", () => {
    const venvs = join(root, "pipx");
    const bin = join(root, "pipx_bin");
    mkdirSync(venvs);
    mkdirSync(bin);
    expect(new Set(toolInstallDirs({ PIPX_HOME: venvs, PIPX_BIN_DIR: bin }, []))).toEqual(
      new Set([venvs, bin]),
    );
  });

  it("skips unset, relative, missing and file entries, and those in or around a workspace", () => {
    const workspace = join(root, "repo");
    mkdirSync(join(workspace, "venvs"), { recursive: true });
    const file = join(root, "a-file");
    writeFileSync(file, "x");
    expect(toolInstallDirs({}, [])).toEqual([]);
    expect(toolInstallDirs({ PIPX_HOME: "pipx", PIPX_BIN_DIR: join(root, "missing") }, [])).toEqual(
      [],
    );
    expect(toolInstallDirs({ PIPX_HOME: file }, [])).toEqual([]);
    expect(toolInstallDirs({ PIPX_HOME: join(workspace, "venvs") }, [workspace])).toEqual([]);
    expect(toolInstallDirs({ PIPX_HOME: root }, [workspace])).toEqual([]);
  });
});

describe("within", () => {
  it("is true for the directory itself and what is below it, false for a prefix sibling", () => {
    expect(within("/a/b", "/a/b")).toBe(true);
    expect(within("/a/b/c", "/a/b")).toBe(true);
    expect(within("/a/bc", "/a/b")).toBe(false);
    expect(within("/a", "/a/b")).toBe(false);
  });
});

describe("hideCommands", () => {
  it("covers each directory with an empty tmpfs and fails the launch when it cannot", () => {
    const script = hideCommands(["/tmp/run/host-askpass-ab", "relative"], "/usr/bin/mount");
    expect(script).toBe(
      "[ ! -d '/tmp/run/host-askpass-ab' ] || '/usr/bin/mount' -t tmpfs tmpfs '/tmp/run/host-askpass-ab' 2>/dev/null || " +
        "{ echo 'the sandbox could not hide /tmp/run/host-askpass-ab, so the shell was not started' >&2; exit 125; };",
    );
    expect(hideCommands([], "/usr/bin/mount")).toBe("");
  });
});

describe("writablePathDirs", () => {
  let root: string;
  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "sbx-pathdirs-")));
  });
  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  const dir = (name: string, mode: number) => {
    const path = join(root, name);
    mkdirSync(path, { recursive: true });
    chmodSync(path, mode);
    return path;
  };

  // "root-controlled" is decided from the mode here: nobody but the owner may write
  const probe = {
    isRootControlled: (path: string) => path.endsWith("closed"),
  };

  it("returns the PATH directories the sandboxed user could write into", () => {
    const open = dir("usr-local-bin", 0o777);
    const closed = dir("closed", 0o755);
    expect(writablePathDirs(`${open}:${closed}`, [], probe)).toEqual([open]);
  });

  it("leaves the checkout and the run's temp dir writable, whatever is on PATH", () => {
    const workspace = dir("repo", 0o777);
    const bin = dir(join("repo", "node_modules", ".bin"), 0o777);
    const temp = dir("temp", 0o777);
    const shim = dir(join("temp", "pm-bin"), 0o777);
    const open = dir("elsewhere", 0o777);
    expect(writablePathDirs([bin, shim, open].join(":"), [workspace, temp], probe)).toEqual([open]);
  });

  it("skips relative entries, empty entries, missing directories and files, and repeats", () => {
    const open = dir("open", 0o777);
    const file = join(root, "a-file");
    writeFileSync(file, "x");
    expect(
      writablePathDirs(`:relative/bin:${join(root, "missing")}:${open}:${open}`, [], probe),
    ).toEqual([open]);
    // a file named on PATH is not a directory to seal
    expect(writablePathDirs(file, [], { isRootControlled: () => false })).toEqual([]);
  });

  it("is empty for an unset PATH", () => {
    expect(writablePathDirs(undefined, [], probe)).toEqual([]);
  });
});

describe("tempDirPathEntries", () => {
  let root: string;
  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "sbx-temppath-")));
  });
  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("returns every PATH entry strictly inside the temp dir, not just the shim dir", () => {
    const temp = join(root, "temp");
    const shim = join(temp, "pm-bin");
    const other = join(temp, "tools", "bin");
    const outside = join(root, "elsewhere");
    for (const dir of [shim, other, outside]) mkdirSync(dir, { recursive: true });
    expect(tempDirPathEntries([shim, outside, other, shim].join(":"), temp).sort()).toEqual(
      [other, shim].sort(),
    );
  });

  it("leaves the temp dir itself, relative entries, missing ones outside it and an unset PATH alone", () => {
    const temp = join(root, "temp");
    mkdirSync(temp, { recursive: true });
    const outsideMissing = join(root, "missing");
    expect(tempDirPathEntries(`${temp}:bin:${outsideMissing}:`, temp)).toEqual([]);
    expect(tempDirPathEntries(undefined, temp)).toEqual([]);
    // a missing entry elsewhere is not ours to create
    expect(() => statSync(outsideMissing)).toThrow();
  });

  it("creates a PATH entry under the temp dir that does not exist yet, then seals it", () => {
    const temp = join(root, "temp");
    mkdirSync(temp, { recursive: true });
    const later = join(temp, "setup", "bin");
    // without this the shell could create it and plant programs for the next spawn to find
    expect(tempDirPathEntries(`${later}:/usr/bin`, temp)).toEqual([later]);
    expect(statSync(later).isDirectory()).toBe(true);
  });

  it("refuses a PATH entry under the temp dir that cannot be a directory", () => {
    const temp = join(root, "temp");
    mkdirSync(temp, { recursive: true });
    const file = join(temp, "a-file");
    writeFileSync(file, "x");
    // a file there could be replaced by a directory of programs, so it is not skipped
    expect(() => tempDirPathEntries(file, temp)).toThrow(/not a directory/);
    expect(() => tempDirPathEntries(join(file, "bin"), temp)).toThrow();
  });

  it("follows a symlink out of the temp dir and into it by real path", () => {
    const temp = join(root, "temp");
    const real = join(temp, "real-bin");
    const outside = join(root, "outside");
    mkdirSync(real, { recursive: true });
    mkdirSync(outside, { recursive: true });
    symlinkSync(real, join(root, "link-in"));
    symlinkSync(outside, join(temp, "link-out"));
    expect(tempDirPathEntries(`${join(root, "link-in")}:${join(temp, "link-out")}`, temp)).toEqual([
      real,
    ]);
  });
});

describe("actionRootDirs", () => {
  let root: string;
  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "sbx-actionroot-")));
  });
  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  const action = () => {
    const dir = join(root, "_actions", "example-org", "example-action", "abc123");
    mkdirSync(join(dir, "src"), { recursive: true });
    mkdirSync(join(dir, "node_modules"), { recursive: true });
    writeFileSync(join(dir, "package.json"), "{}");
    writeFileSync(join(dir, "src", "entry.ts"), "");
    return dir;
  };

  it("takes GITHUB_ACTION_PATH, including its node_modules", () => {
    const dir = action();
    expect(actionRootDirs(dir, undefined, [])).toEqual([dir]);
  });

  it("finds the package root above the entry module when GITHUB_ACTION_PATH is unset", () => {
    const dir = action();
    expect(actionRootDirs(undefined, join(dir, "src", "entry.ts"), [])).toEqual([dir]);
  });

  it("names the root once when both point at it, and the entry's directory without a package.json", () => {
    const dir = action();
    expect(actionRootDirs(dir, join(dir, "src", "entry.ts"), [])).toEqual([dir]);
    const bare = join(root, "bare");
    mkdirSync(bare, { recursive: true });
    expect(
      actionRootDirs(undefined, join(bare, "cli.mjs"), [], { hasPackageJson: () => false }),
    ).toEqual([bare]);
  });

  it("leaves a root that is, holds or sits inside the checkout or temp dir writable", () => {
    const dir = action();
    expect(actionRootDirs(dir, undefined, [dir])).toEqual([]);
    expect(actionRootDirs(dir, undefined, [join(dir, "src")])).toEqual([]);
    expect(actionRootDirs(dir, undefined, [root])).toEqual([]);
  });

  it("skips relative and missing paths", () => {
    expect(actionRootDirs("relative/dir", "entry.ts", [])).toEqual([]);
    expect(actionRootDirs(join(root, "missing"), undefined, [])).toEqual([]);
  });
});

describe("harness assets written under a temp dir an earlier sandbox could write", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "host-harness-"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("prepareHarnessSeal pre-creates each name so every launch seals it from the start", () => {
    prepareHarnessSeal(dir, ["host-stop-hook.sh", "host-gate.mjs"]);
    expect(readdirSync(dir).sort()).toEqual(["host-gate.mjs", "host-stop-hook.sh"]);
    for (const name of ["host-gate.mjs", "host-stop-hook.sh"]) {
      const info = lstatSync(join(dir, name));
      expect(info.isFile()).toBe(true);
      expect(info.size).toBe(0);
      expect(info.nlink).toBe(1);
    }
  });

  it("prepareHarnessSeal throws when a name cannot be created", () => {
    expect(() => prepareHarnessSeal(join(dir, "missing"), ["host-a"])).toThrow(/ENOENT/);
  });

  it("prepareHarnessSeal keeps a regular file already there and refuses a planted symlink", () => {
    writeFileSync(join(dir, "host-a"), "x");
    prepareHarnessSeal(dir, ["host-a"]);
    expect(readFileSync(join(dir, "host-a"), "utf8")).toBe("x");
    symlinkSync("/etc/passwd", join(dir, "host-b"));
    expect(() => prepareHarnessSeal(dir, ["host-b"])).toThrow(/not a regular file/);
  });

  it("writeHarnessFile writes the pre-created file in place and sets its mode", () => {
    prepareHarnessSeal(dir, ["host-stop-hook.sh"]);
    const path = join(dir, "host-stop-hook.sh");
    const before = statSync(path).ino;
    writeHarnessFile(path, "#!/bin/sh\n", 0o755);
    expect(readFileSync(path, "utf8")).toBe("#!/bin/sh\n");
    expect(statSync(path).ino).toBe(before);
    expect(statSync(path).mode & 0o777).toBe(0o755);
  });

  it("writeHarnessFile tightens the mode of an existing, looser file", () => {
    const path = join(dir, "host-loose.json");
    writeFileSync(path, "old");
    chmodSync(path, 0o666);
    writeHarnessFile(path, "{}", 0o600);
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(readFileSync(path, "utf8")).toBe("{}");
  });

  it("writeHarnessFile creates the file when nothing was pre-created", () => {
    const path = join(dir, "host-new.json");
    writeHarnessFile(path, "{}", 0o644);
    expect(readFileSync(path, "utf8")).toBe("{}");
  });

  it("writeHarnessFile does not write through a symlink planted at the name", () => {
    const outside = join(dir, "outside.txt");
    writeFileSync(outside, "keep");
    const path = join(dir, "host-gate.mjs");
    symlinkSync(outside, path);
    expect(() => writeHarnessFile(path, "evil", 0o755)).toThrow();
    expect(readFileSync(outside, "utf8")).toBe("keep");
  });

  it("writeHarnessFile refuses a hardlink to another file and leaves that file alone", () => {
    const shared = join(dir, "tracked.tf");
    writeFileSync(shared, "resource {}");
    const path = join(dir, "host-gate.mjs");
    linkSync(shared, path);
    expect(() => writeHarnessFile(path, "evil", 0o755)).toThrow(/more than one link/);
    expect(readFileSync(shared, "utf8")).toBe("resource {}");
  });

  // A FIFO with no reader blocks open(2) for ever, and openSync blocks the whole event loop, so
  // the call runs in a child with a hard timeout: unfixed, the child is killed by the timeout
  // (signal set); fixed, the open is refused straight away.
  it.skipIf(process.platform === "win32")(
    "writeHarnessFile refuses a FIFO planted at the name without blocking",
    () => {
      const fifo = join(dir, "arkwarden.sarif");
      expect(spawnSync("mkfifo", [fifo]).status).toBe(0);
      const module = pathToFileURL(join(import.meta.dirname, "seal.ts")).href;
      const script = `import { writeHarnessFile } from ${JSON.stringify(module)};
try { writeHarnessFile(${JSON.stringify(fifo)}, "{}", 0o644); console.log("wrote"); }
catch (err) { console.log(String(err.code ?? err.message)); }`;
      const run = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
        encoding: "utf8",
        timeout: 5000,
      });
      expect(run.signal).toBeNull();
      expect(run.status).toBe(0);
      expect(run.stdout.trim()).toMatch(/ENXIO|not a regular file/);
    },
    15_000,
  );

  it.skipIf(process.platform === "win32")(
    "writeHarnessFile refuses a FIFO that has a reader, and a device, as not regular files",
    () => {
      const fifo = join(dir, "read.fifo");
      expect(spawnSync("mkfifo", [fifo]).status).toBe(0);
      const reader = openSync(fifo, constants.O_RDONLY | constants.O_NONBLOCK);
      try {
        expect(() => writeHarnessFile(fifo, "{}", 0o644)).toThrow(/not a regular file/);
      } finally {
        closeSync(reader);
      }
      expect(() => writeHarnessFile("/dev/null", "{}", 0o644)).toThrow(/not a regular file/);
    },
  );

  describe("writes confined to a root", () => {
    let root: string;
    let outside: string;
    beforeEach(() => {
      root = join(dir, "workspace");
      outside = join(dir, "outside");
      mkdirSync(root);
      mkdirSync(outside);
    });

    it("writes a nested file under the root, creating its directories", () => {
      const nested = join(root, "compliance", "deep");
      mkdirWithin(root, nested);
      writeHarnessFile(join(nested, "a.json"), "{}", 0o644, root);
      expect(readFileSync(join(nested, "a.json"), "utf8")).toBe("{}");
    });

    it("rewrites an existing file under the root in place", () => {
      mkdirSync(join(root, "compliance"));
      const path = join(root, "compliance", "a.json");
      writeFileSync(path, "old");
      writeHarnessFile(path, "new", 0o644, root);
      expect(readFileSync(path, "utf8")).toBe("new");
    });

    it("follows a link that stays inside the root", () => {
      mkdirSync(join(root, "real"));
      symlinkSync(join(root, "real"), join(root, "compliance"));
      writeHarnessFile(join(root, "compliance", "a.json"), "{}", 0o644, root);
      expect(readFileSync(join(root, "real", "a.json"), "utf8")).toBe("{}");
    });

    it("refuses a parent directory swapped for a link out of the root and leaves the outside file alone", () => {
      writeFileSync(join(outside, "a.json"), "keep");
      symlinkSync(outside, join(root, "compliance"));
      expect(() =>
        writeHarnessFile(join(root, "compliance", "a.json"), "evil", 0o644, root),
      ).toThrow(/outside the workspace/);
      expect(readFileSync(join(outside, "a.json"), "utf8")).toBe("keep");
    });

    it("refuses a nested parent link and creates nothing outside", () => {
      mkdirSync(join(root, "compliance"));
      symlinkSync(outside, join(root, "compliance", "sub"));
      expect(() =>
        writeHarnessFile(join(root, "compliance", "sub", "new.json"), "evil", 0o644, root),
      ).toThrow(/outside the workspace/);
      expect(existsSync(join(outside, "new.json"))).toBe(false);
    });

    it("refuses a path whose parent lies outside the root", () => {
      expect(() => writeHarnessFile(join(outside, "a.json"), "evil", 0o644, root)).toThrow(
        /outside the workspace/,
      );
      expect(existsSync(join(outside, "a.json"))).toBe(false);
    });

    it("does not create directories through a link out of the root", () => {
      symlinkSync(outside, join(root, "compliance"));
      expect(() => mkdirWithin(root, join(root, "compliance", "made"))).toThrow(
        /outside the workspace/,
      );
      expect(existsSync(join(outside, "made"))).toBe(false);
    });

    it("refuses a directory outside the root", () => {
      expect(() => mkdirWithin(root, join(outside, "made"))).toThrow(/outside the workspace/);
      expect(existsSync(join(outside, "made"))).toBe(false);
    });

    it("refuses the root's own parent before making anything", () => {
      expect(() => mkdirWithin(root, dir)).toThrow(
        `${dir} is outside the workspace; refusing to create it`,
      );
    });

    it("accepts a workspace root reached through a symlink, whichever name the paths use", () => {
      const linkedRoot = join(dir, "linked-workspace");
      symlinkSync(root, linkedRoot);
      const nested = join(linkedRoot, "compliance", "deep");
      mkdirWithin(linkedRoot, nested);
      writeHarnessFile(join(nested, "a.json"), "{}", 0o644, linkedRoot);
      expect(readFileSync(join(root, "compliance", "deep", "a.json"), "utf8")).toBe("{}");
      // the same tree named by its real path while the root is the link
      const real = join(root, "compliance", "real");
      mkdirWithin(linkedRoot, real);
      writeHarnessFile(join(real, "b.json"), "{}", 0o644, linkedRoot);
      expect(readFileSync(join(real, "b.json"), "utf8")).toBe("{}");
    });

    it("still refuses a link planted inside a root that is itself reached through a link", () => {
      const linkedRoot = join(dir, "linked-workspace");
      symlinkSync(root, linkedRoot);
      symlinkSync(outside, join(root, "compliance"));
      expect(() => mkdirWithin(linkedRoot, join(linkedRoot, "compliance", "made"))).toThrow(
        /outside the workspace/,
      );
      expect(existsSync(join(outside, "made"))).toBe(false);
      expect(() =>
        writeHarnessFile(join(linkedRoot, "compliance", "a.json"), "evil", 0o644, linkedRoot),
      ).toThrow(/outside the workspace/);
      expect(existsSync(join(outside, "a.json"))).toBe(false);
    });
  });

  it("writeToolOutputFile creates the named file when it is free", () => {
    const path = writeToolOutputFile(dir, "commit-abc1234.diff", "diff");
    expect(path).toBe(join(dir, "commit-abc1234.diff"));
    expect(readFileSync(path, "utf8")).toBe("diff");
  });

  it("writeToolOutputFile never writes through a symlink planted at the name", () => {
    const outside = join(dir, "host-gate.mjs");
    writeFileSync(outside, "keep");
    symlinkSync(outside, join(dir, "commit-abc1234.diff"));
    const path = writeToolOutputFile(dir, "commit-abc1234.diff", "## Files (1)");
    expect(readFileSync(outside, "utf8")).toBe("keep");
    expect(path).not.toBe(join(dir, "commit-abc1234.diff"));
    expect(path).toMatch(/commit-abc1234-[0-9a-f]{12}\.diff$/);
    expect(readFileSync(path, "utf8")).toBe("## Files (1)");
  });

  it("writeToolOutputFile does not follow a dangling link or reuse an existing file", () => {
    symlinkSync(join(dir, "not-there"), join(dir, "a.md"));
    const first = writeToolOutputFile(dir, "a.md", "one");
    expect(existsSync(join(dir, "not-there"))).toBe(false);
    writeFileSync(join(dir, "b.md"), "taken");
    const second = writeToolOutputFile(dir, "b.md", "two");
    expect(readFileSync(join(dir, "b.md"), "utf8")).toBe("taken");
    expect(readFileSync(first, "utf8")).toBe("one");
    expect(readFileSync(second, "utf8")).toBe("two");
  });
});

describe("privateHomeCommands", () => {
  it("mounts a tmpfs owned by the command's user over the home, and ends the launch if it cannot", () => {
    const script = privateHomeCommands("/tmp/tool-home-ab12", "/usr/bin/mount", {
      uid: 1001,
      gid: 121,
    });
    expect(script).toContain(
      "'/usr/bin/mount' -t tmpfs -o mode=0700,uid=1001,gid=121 tmpfs '/tmp/tool-home-ab12' ||",
    );
    expect(script).toContain("exit 125");
    expect(script).toContain("so it was not started");
  });

  it("quotes a path with a quote in it", () => {
    expect(privateHomeCommands("/tmp/a'b", "/usr/bin/mount", { uid: 1, gid: 1 })).toContain(
      "tmpfs '/tmp/a'\\''b' ||",
    );
  });
});

describe("linkedToolDirs", () => {
  let root: string;
  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "sbx-links-")));
    for (const dir of ["bin", "lib/node_modules/npm/bin", "venv/bin", "repo"]) {
      mkdirSync(join(root, dir), { recursive: true });
    }
    for (const file of ["lib/node_modules/npm/bin/npm-cli.js", "venv/bin/checkov", "repo/run"]) {
      writeFileSync(join(root, file), "x");
    }
    symlinkSync(join(root, "lib/node_modules/npm/bin/npm-cli.js"), join(root, "bin/npm"));
    symlinkSync(join(root, "venv/bin/checkov"), join(root, "bin/checkov"));
    symlinkSync(join(root, "repo/run"), join(root, "bin/run"));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  const writable = { isRootControlled: () => false };

  it("names what holds the files the PATH links point at, outside the workspaces", () => {
    const found = linkedToolDirs(join(root, "bin"), [join(root, "repo")], undefined, writable);
    expect(found.sort()).toEqual([join(root, "lib/node_modules"), join(root, "venv")]);
  });

  it("names the file alone where its directory holds a workspace or is the home", () => {
    const found = linkedToolDirs(
      join(root, "bin"),
      [join(root, "repo")],
      join(root, "venv"),
      writable,
    );
    expect(found).toContain(join(root, "venv/bin/checkov"));
  });

  it("leaves what only root can change", () => {
    const probe = { isRootControlled: () => true };
    expect(linkedToolDirs(join(root, "bin"), [], undefined, probe)).toEqual([]);
  });

  it("names the directories that hold a link on the way, so it cannot be repointed", () => {
    for (const dir of ["opt/v1/bin", "other/bin", "sdk/v2/bin"]) {
      mkdirSync(join(root, dir), { recursive: true });
    }
    writeFileSync(join(root, "opt/v1/bin/t"), "x");
    writeFileSync(join(root, "sdk/v2/bin/u"), "x");
    symlinkSync("v1", join(root, "opt/current"));
    symlinkSync(join(root, "opt/current/bin/t"), join(root, "other/bin/t"));
    // the PATH entry itself goes through a link
    symlinkSync("v2", join(root, "sdk/latest"));
    const path = [join(root, "other/bin"), join(root, "sdk/latest/bin")].join(":");

    const found = linkedToolDirs(path, [], undefined, writable);
    expect(found.sort()).toEqual(
      [join(root, "opt"), join(root, "opt/v1"), join(root, "sdk")].sort(),
    );
    // not where the holder is the home
    expect(linkedToolDirs(path, [], join(root, "opt"), writable)).not.toContain(join(root, "opt"));
  });
});
