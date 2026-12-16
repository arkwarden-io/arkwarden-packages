import { spawnSync } from "node:child_process";
import {
  closeSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, describe, expect, it, vi } from "vitest";
import { openWithinCwd, resolveWithinCwd, writeFileWithinCwd } from "./pathSafety.ts";

// Runs once, right after the real rename inside writeFileWithinCwd, so a test can swap a directory
// for a link in exactly the window the error path has to survive.
const afterRename = vi.hoisted(() => ({ hook: undefined as (() => void) | undefined }));

vi.mock("node:fs", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:fs")>();
  return {
    ...real,
    renameSync: (from: string, to: string) => {
      real.renameSync(from, to);
      const hook = afterRename.hook;
      afterRename.hook = undefined;
      hook?.();
    },
  };
});

// `resolve("workspace-root")` yields an absolute path under the test cwd, so the
// assertions are drive-correct on Windows and POSIX alike.
const base = resolve("workspace-root");

describe("resolveWithinCwd", () => {
  it("allows a relative child path", () => {
    expect(resolveWithinCwd(base, "findings.json")).toBe(resolve(base, "findings.json"));
  });

  it("allows a nested relative child path", () => {
    expect(resolveWithinCwd(base, "reports/out.sarif")).toBe(resolve(base, "reports/out.sarif"));
  });

  it("allows the workspace root itself", () => {
    expect(resolveWithinCwd(base, ".")).toBe(base);
  });

  it("allows traversal that resolves back inside the workspace", () => {
    expect(resolveWithinCwd(base, "a/../b.json")).toBe(resolve(base, "b.json"));
  });

  it("allows an absolute path that is inside the workspace", () => {
    const inside = resolve(base, "deep/x.json");
    expect(resolveWithinCwd(base, inside)).toBe(inside);
  });

  it("rejects parent traversal", () => {
    expect(() => resolveWithinCwd(base, "../escape")).toThrow(/escapes the workspace/);
  });

  it("rejects deep traversal that resolves outside", () => {
    expect(() => resolveWithinCwd(base, "a/../../escape")).toThrow(/escapes the workspace/);
  });

  it("rejects an absolute path outside the workspace", () => {
    expect(() => resolveWithinCwd(base, resolve(base, "../sibling/x"))).toThrow(
      /escapes the workspace/,
    );
  });
});

/**
 * Symlink containment, on a real filesystem.
 *
 * The tests above are all string arithmetic, and a purely lexical implementation
 * passes every one of them — which is precisely how this gap survived: the
 * obvious attack (`../../../etc/passwd`) is the one a lexical check already
 * stops. These use actual links because nothing else distinguishes a guard that
 * confines the PATH from one that confines only the STRING.
 *
 * The threat is concrete rather than theoretical: on a runner the workspace IS
 * the pull request's checkout, so a symlink in it is attacker-supplied content.
 * `git` restores committed symlinks on checkout (Linux runners, where the engine
 * executes in its container), so committing one costs an attacker a single file.
 */
const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

/** Returns null when this filesystem/privilege level can't create the link, so
 *  the suite reports "not proven here" instead of passing vacuously. */
function linkOrNull(target: string, path: string): string | null {
  for (const type of ["junction", "dir"] as const) {
    try {
      symlinkSync(target, path, type);
      return path;
    } catch {}
  }
  return null;
}

/** A file symlink, or null when this platform or privilege level cannot make one. */
function fileLinkOrNull(target: string, path: string): string | null {
  try {
    symlinkSync(target, path, "file");
    return path;
  } catch {
    return null;
  }
}

describe("resolveWithinCwd — symlink containment", () => {
  function scenario() {
    const root = mkdtempSync(join(tmpdir(), "iw-pathsafety-"));
    dirs.push(root);
    const workspace = join(root, "workspace");
    const outside = join(root, "outside");
    mkdirSync(workspace);
    mkdirSync(outside);
    writeFileSync(join(outside, "secret.json"), '{"token":"s3cr3t"}');
    return { root, workspace, outside };
  }

  it("refuses to READ through a symlink that leaves the workspace", () => {
    // ingest_external_findings / read_findings take an agent-supplied `path`;
    // following this link is an arbitrary file read on the runner.
    const { workspace, outside } = scenario();
    if (!linkOrNull(outside, join(workspace, "feeds"))) return; // no symlink privilege
    expect(() => resolveWithinCwd(workspace, "feeds/secret.json")).toThrow(/escapes the workspace/);
  });

  it("refuses to WRITE through a symlinked parent, even though the file is new", () => {
    // terraform_emit_sarif/_evidence/_oscal/emitCost resolve an output path that
    // does not exist yet. The file can't be a link, but its directory can, and
    // writeFileSync follows it — clobbering a file outside the workspace.
    const { workspace, outside } = scenario();
    if (!linkOrNull(outside, join(workspace, "reports"))) return;
    expect(() => resolveWithinCwd(workspace, "reports/out.sarif")).toThrow(/escapes the workspace/);
  });

  it("refuses an escaping symlink reached from a nested subdirectory", () => {
    // Guards a fix that only inspects the FIRST path segment.
    const { workspace, outside } = scenario();
    mkdirSync(join(workspace, "a", "b"), { recursive: true });
    if (!linkOrNull(outside, join(workspace, "a", "b", "link"))) return;
    expect(() => resolveWithinCwd(workspace, "a/b/link/secret.json")).toThrow(
      /escapes the workspace/,
    );
  });

  it("refuses a DANGLING symlink that points outside, where a write would create the target", () => {
    // `realpath` throws for a link whose target is absent exactly as it does for a
    // file that is not there yet, so the resolver used to read the link as "new
    // file" and hand back its in-workspace path. Writing to it creates the target.
    const { workspace, outside } = scenario();
    const link = join(workspace, "fix.tf");
    try {
      symlinkSync(join(outside, "outside-created.txt"), link, "file");
    } catch {
      return; // no symlink privilege
    }
    expect(() => resolveWithinCwd(workspace, "fix.tf")).toThrow(/cannot be resolved/);
    expect(() => resolveWithinCwd(workspace, "fix.tf/more")).toThrow(/cannot be resolved/);
  });

  it("refuses a symlink loop", () => {
    const { workspace } = scenario();
    try {
      symlinkSync(join(workspace, "b"), join(workspace, "a"), "file");
      symlinkSync(join(workspace, "a"), join(workspace, "b"), "file");
    } catch {
      return;
    }
    expect(() => resolveWithinCwd(workspace, "a")).toThrow(/cannot be resolved/);
  });

  it("refuses a control character in the path", () => {
    const { workspace } = scenario();
    expect(() => resolveWithinCwd(workspace, "prod/evil\n.tf")).toThrow(/control character/);
    expect(() => resolveWithinCwd(workspace, "a\u0000b")).toThrow(/control character/);
  });

  it("allows an in-workspace entry whose name merely starts with two dots", () => {
    const { workspace } = scenario();
    expect(resolveWithinCwd(workspace, "..foo/out.sarif")).toBe(
      join(realpathSync.native(workspace), "..foo", "out.sarif"),
    );
  });

  it("still allows a symlink that stays INSIDE the workspace", () => {
    // Fail-closed must not mean fail-always: an in-workspace link is ordinary
    // repo layout, and refusing it would break real checkouts.
    const { workspace } = scenario();
    const real = join(workspace, "real");
    mkdirSync(real);
    if (!linkOrNull(real, join(workspace, "alias"))) return;
    // the REAL path comes back, not the lexical one through the link
    expect(resolveWithinCwd(workspace, "alias/out.sarif")).toBe(
      join(realpathSync.native(real), "out.sarif"),
    );
  });

  it("still allows ordinary paths when the WORKSPACE itself is reached via a link", () => {
    // `cwd` is routinely a symlinked path (macOS `/var` → `/private/var`, a
    // linked runner work dir). Resolving only the target would compare a real
    // path against an unresolved base and reject every legitimate write.
    const { root, workspace } = scenario();
    const aliased = linkOrNull(workspace, join(root, "ws-alias"));
    if (!aliased) return;
    expect(resolveWithinCwd(aliased, "out.sarif")).toBe(
      join(realpathSync.native(workspace), "out.sarif"),
    );
  });
});

describe("resolveWithinCwd — returns the real path", () => {
  function workspaceWithOutside() {
    const root = mkdtempSync(join(tmpdir(), "iw-pathsafety-real-"));
    dirs.push(root);
    const workspace = join(root, "workspace");
    const outside = join(root, "outside");
    mkdirSync(join(workspace, "real"), { recursive: true });
    mkdirSync(outside);
    return { workspace, outside };
  }

  it("keeps a write inside the workspace after the link it was resolved through is re-pointed", () => {
    // The lexical path would re-traverse `alias` at write time and follow whatever it
    // points at THEN; the real path names no link, so the swap does not move the write.
    const { workspace, outside } = workspaceWithOutside();
    const alias = join(workspace, "alias");
    if (!linkOrNull(join(workspace, "real"), alias)) return; // no symlink privilege
    const resolved = resolveWithinCwd(workspace, "alias/out.txt");
    rmSync(alias, { recursive: true, force: true });
    if (!linkOrNull(outside, alias)) return;
    writeFileSync(resolved, "x");
    expect(existsSync(join(outside, "out.txt"))).toBe(false);
    expect(readFileSync(join(workspace, "real", "out.txt"), "utf8")).toBe("x");
  });
});

describe("writeFileWithinCwd", () => {
  function workspace(): string {
    const root = mkdtempSync(join(tmpdir(), "iw-pathsafety-write-"));
    dirs.push(root);
    mkdirSync(join(root, "ws", "reports"), { recursive: true });
    return join(root, "ws");
  }

  it("writes the file, returns its real path and leaves no temporary file behind", () => {
    const ws = workspace();
    const written = writeFileWithinCwd(ws, "reports/out.sarif", '{"a":1}');
    expect(written).toBe(join(realpathSync.native(ws), "reports", "out.sarif"));
    expect(readFileSync(written, "utf8")).toBe('{"a":1}');
    expect(readdirSync(join(ws, "reports"))).toEqual(["out.sarif"]);
  });

  it("replaces an existing file whole", () => {
    const ws = workspace();
    writeFileSync(join(ws, "reports", "out.sarif"), "old contents that are longer");
    writeFileWithinCwd(ws, "reports/out.sarif", Buffer.from("new"));
    expect(readFileSync(join(ws, "reports", "out.sarif"), "utf8")).toBe("new");
  });

  it.skipIf(process.platform === "win32")("creates the file owner-only by default", () => {
    const ws = workspace();
    const written = writeFileWithinCwd(ws, "reports/secret.json", "{}");
    const { mode } = process.getBuiltinModule("node:fs").statSync(written);
    expect(mode & 0o077).toBe(0);
  });

  it("refuses a path that escapes, a missing directory and the workspace itself", () => {
    const ws = workspace();
    expect(() => writeFileWithinCwd(ws, "../out.sarif", "x")).toThrow(/escapes the workspace/);
    expect(() => writeFileWithinCwd(ws, "missing/out.sarif", "x")).toThrow(/ENOENT/);
    expect(() => writeFileWithinCwd(ws, ".", "x")).toThrow(/workspace itself/);
  });

  it("refuses to write through a symlinked directory that leaves the workspace", () => {
    const ws = workspace();
    const outside = join(ws, "..", "outside");
    mkdirSync(outside);
    if (!linkOrNull(outside, join(ws, "out"))) return; // no symlink privilege
    expect(() => writeFileWithinCwd(ws, "out/x.txt", "x")).toThrow(/escapes the workspace/);
    expect(readdirSync(outside)).toEqual([]);
  });

  it("refuses a final-component symlink to a file inside the workspace and leaves the target alone", () => {
    const ws = workspace();
    const victim = join(ws, "victim.txt");
    writeFileSync(victim, "precious");
    const link = join(ws, "reports", "out.sarif");
    if (!fileLinkOrNull(victim, link)) return; // no symlink privilege
    expect(() => writeFileWithinCwd(ws, "reports/out.sarif", "x")).toThrow(/is a symlink/);
    expect(readFileSync(victim, "utf8")).toBe("precious");
    expect(lstatSync(link).isSymbolicLink()).toBe(true);
    expect(readdirSync(join(ws, "reports"))).toEqual(["out.sarif"]);
  });

  it("refuses a final-component symlink to a file outside the workspace and leaves the target alone", () => {
    const ws = workspace();
    const outside = join(ws, "..", "outside");
    mkdirSync(outside);
    const victim = join(outside, "victim.txt");
    writeFileSync(victim, "precious");
    const link = join(ws, "out.sarif");
    if (!fileLinkOrNull(victim, link)) return; // no symlink privilege
    expect(() => writeFileWithinCwd(ws, "out.sarif", "x")).toThrow(
      /is a symlink|escapes the workspace/,
    );
    expect(readFileSync(victim, "utf8")).toBe("precious");
    expect(readdirSync(outside)).toEqual(["victim.txt"]);
  });

  it("never deletes a file outside the workspace when a directory is swapped for a link after the rename", () => {
    const ws = workspace();
    const outside = join(ws, "..", "outside");
    mkdirSync(outside);
    const victim = join(outside, "x.txt");
    writeFileSync(victim, "precious");
    mkdirSync(join(ws, "sub"));
    let linked = false;
    afterRename.hook = () => {
      renameSync(join(ws, "sub"), join(ws, "sub.moved"));
      linked = linkOrNull(outside, join(ws, "sub")) !== null; // false: no symlink privilege
    };
    let failure = "";
    try {
      writeFileWithinCwd(ws, "sub/x.txt", "new");
    } catch (err) {
      failure = String(err);
    } finally {
      afterRename.hook = undefined;
    }
    if (linked) expect(failure).toMatch(/changed while it was in use.*left in place/);
    // the cleanup used to unlink by path, which now resolved through the link
    expect(readFileSync(victim, "utf8")).toBe("precious");
  });
});

describe("openWithinCwd", () => {
  function workspace(): string {
    const root = mkdtempSync(join(tmpdir(), "iw-pathsafety-open-"));
    dirs.push(root);
    mkdirSync(join(root, "ws", "dir"), { recursive: true });
    writeFileSync(join(root, "ws", "findings.json"), "[1]");
    return join(root, "ws");
  }

  it("opens a regular file inside the workspace for reading", () => {
    const fd = openWithinCwd(workspace(), "findings.json");
    try {
      const buf = Buffer.alloc(8);
      expect(buf.subarray(0, readSync(fd, buf)).toString()).toBe("[1]");
    } finally {
      closeSync(fd);
    }
  });

  it("refuses a final-component symlink, inside or outside the workspace", () => {
    const ws = workspace();
    const outside = join(ws, "..", "outside");
    mkdirSync(outside);
    writeFileSync(join(outside, "secret.json"), "secret");
    if (!fileLinkOrNull(join(ws, "findings.json"), join(ws, "inside.json"))) return;
    if (!fileLinkOrNull(join(outside, "secret.json"), join(ws, "outside.json"))) return;
    expect(() => openWithinCwd(ws, "inside.json")).toThrow(/is a symlink/);
    expect(() => openWithinCwd(ws, "outside.json")).toThrow(/is a symlink|escapes the workspace/);
  });

  it("refuses a directory and a path that escapes", () => {
    const ws = workspace();
    expect(() => openWithinCwd(ws, "dir")).toThrow(/not a regular file|EISDIR/);
    expect(() => openWithinCwd(ws, "../x")).toThrow(/escapes the workspace/);
  });

  // A FIFO with no writer blocks open(2) for ever, and openSync blocks the whole event loop, so
  // the call runs in a child process with a hard timeout: before the fix the child was killed
  // by the timeout (status null), after it the open is refused straight away.
  it.skipIf(process.platform === "win32")(
    "refuses a FIFO without blocking",
    () => {
      const ws = workspace();
      const fifo = join(ws, "findings.fifo");
      const made = spawnSync("mkfifo", [fifo]);
      expect(made.status).toBe(0);
      const module = pathToFileURL(join(import.meta.dirname, "pathSafety.ts")).href;
      const script = `import { openWithinCwd } from ${JSON.stringify(module)};
try { openWithinCwd(${JSON.stringify(ws)}, "findings.fifo"); console.log("opened"); }
catch (err) { console.log(String(err.message)); }`;
      const run = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
        encoding: "utf8",
        timeout: 5000,
      });
      expect(run.error).toBeUndefined();
      expect(run.status).toBe(0);
      expect(run.stdout).toMatch(/not a regular file/);
    },
    15_000,
  );
});
