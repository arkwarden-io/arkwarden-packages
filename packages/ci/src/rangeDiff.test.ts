import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { computeIncrementalDiff, postProcessRangeDiff } from "./rangeDiff.ts";

describe("computeIncrementalDiff", () => {
  const sha = (c: string) => c.repeat(40);

  it("runs the range-diff through the injected async runner and post-processes its output", async () => {
    const exec = vi.fn(async () => "1:  aaaaaaa = 1:  bbbbbbb c\n");
    const diff = await computeIncrementalDiff({
      baseBranch: "main",
      beforeSha: sha("a"),
      headSha: sha("b"),
      exec,
    });
    expect(diff).toBeNull(); // identical patches: nothing incremental to report
    expect(exec).toHaveBeenCalledTimes(1);
    expect(exec).toHaveBeenCalledWith(
      expect.stringMatching(/^\/.*\/sh$/),
      expect.arrayContaining([sha("a"), "main", sha("b")]),
      expect.objectContaining({ log: false }),
    );
  });

  it("returns null, not a rejection, when the runner fails", async () => {
    const exec = vi.fn(async () => {
      throw new Error("git failed");
    });
    await expect(
      computeIncrementalDiff({ baseBranch: "main", beforeSha: sha("a"), headSha: sha("b"), exec }),
    ).resolves.toBeNull();
  });

  it("does not run anything for a version that is not a commit hash", async () => {
    const exec = vi.fn(async () => "");
    await expect(
      computeIncrementalDiff({
        baseBranch: "main",
        beforeSha: "--upload-pack=x",
        headSha: sha("b"),
        exec,
      }),
    ).resolves.toBeNull();
    expect(exec).not.toHaveBeenCalled();
  });
});

describe("computeIncrementalDiff safe.directory", () => {
  const sha = (c: string) => c.repeat(40);
  let base: string;

  beforeEach(() => {
    base = mkdtempSync(join(tmpdir(), "rangediff-root-"));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(base, { recursive: true, force: true });
  });

  /** the `safe.directory` value the range-diff child gets when the process runs in `cwd`. */
  async function safeDirectoryFor(cwd: string): Promise<string | undefined> {
    vi.spyOn(process, "cwd").mockReturnValue(cwd);
    const exec = vi.fn(async () => "");
    await computeIncrementalDiff({
      baseBranch: "main",
      beforeSha: sha("a"),
      headSha: sha("b"),
      exec,
    });
    const options = (exec.mock.calls[0] as unknown[] | undefined)?.[2] as
      | { env: Record<string, string> }
      | undefined;
    expect(options?.env.GIT_CONFIG_KEY_0).toBe("safe.directory");
    return options?.env.GIT_CONFIG_VALUE_0;
  }

  it("resolves a subdirectory of a repository to the root", async () => {
    mkdirSync(join(base, ".git"));
    const sub = join(base, "packages", "web");
    mkdirSync(sub, { recursive: true });
    expect(await safeDirectoryFor(sub)).toBe(base);
  });

  it("counts a .git file, as in a worktree or submodule, as the root", async () => {
    writeFileSync(join(base, ".git"), "gitdir: /elsewhere/.git/worktrees/x\n");
    const sub = join(base, "deep", "er");
    mkdirSync(sub, { recursive: true });
    expect(await safeDirectoryFor(sub)).toBe(base);
  });

  it("falls back to the working directory outside a repository", async () => {
    expect(await safeDirectoryFor("/work/not/a/repo")).toBe("/work/not/a/repo");
  });
});

describe("postProcessRangeDiff", () => {
  it("returns null for identical patches", () => {
    const input = "1:  abc1234 = 1:  def5678 x";
    expect(postProcessRangeDiff(input)).toBeNull();
  });

  it("returns null for empty input", () => {
    expect(postProcessRangeDiff("")).toBeNull();
    expect(postProcessRangeDiff("   ")).toBeNull();
  });

  it("returns null when no changes exist between versions", () => {
    const input = [
      "1:  abc1234 ! 1:  def5678 x",
      "     ## src/file.ts ##",
      "     @@ src/file.ts",
      "     +const a = 1;",
      "     +const b = 2;",
    ].join("\n");
    expect(postProcessRangeDiff(input)).toBeNull();
  });

  it("strips inner diff prefix from content lines", () => {
    const input = [
      "1:  abc1234 ! 1:  def5678 x",
      "     ## src/math.ts ##",
      "     @@ src/math.ts",
      "     +  const a = 1;",
      "    -+  const b = 2;",
      "    ++  const b = 3;",
      "     +  const c = 4;",
    ].join("\n");
    expect(postProcessRangeDiff(input)).toMatchInlineSnapshot(`
			" ## src/math.ts ##
			 @@ src/math.ts
			   const a = 1;
			-  const b = 2;
			+  const b = 3;
			   const c = 4;"
		`);
  });

  it("handles context lines (inner space prefix)", () => {
    const input = [
      "1:  abc1234 ! 1:  def5678 x",
      "     ## src/file.ts ##",
      "     @@ src/file.ts",
      "      const base = true;",
      "    - const old = true;",
      "    + const new_ = true;",
      "      const end = true;",
    ].join("\n");
    expect(postProcessRangeDiff(input)).toMatchInlineSnapshot(`
			" ## src/file.ts ##
			 @@ src/file.ts
			 const base = true;
			-const old = true;
			+const new_ = true;
			 const end = true;"
		`);
  });

  it("trims context lines around changes", () => {
    const contextBefore = Array.from(
      { length: 9 },
      (_, i) => `     +const line${i + 1} = ${i + 1};`,
    );
    const contextAfter = Array.from(
      { length: 6 },
      (_, i) => `     +const line${i + 11} = ${i + 11};`,
    );
    const input = [
      "1:  abc1234 ! 1:  def5678 x",
      "     ## src/large.ts ##",
      "     @@ src/large.ts",
      ...contextBefore,
      "    -+const line10 = 10;",
      "    ++const line10 = 100;",
      ...contextAfter,
    ].join("\n");
    expect(postProcessRangeDiff(input)).toMatchInlineSnapshot(`
			" ## src/large.ts ##
			 @@ src/large.ts
			...
			 const line7 = 7;
			 const line8 = 8;
			 const line9 = 9;
			-const line10 = 10;
			+const line10 = 100;
			 const line11 = 11;
			 const line12 = 12;
			 const line13 = 13;"
		`);
  });

  it("handles multiple files", () => {
    const input = [
      "1:  abc ! 1:  def x",
      "     ## src/a.ts ##",
      "     @@ src/a.ts",
      "    -+old line a",
      "    ++new line a",
      "     ## src/b.ts ##",
      "     @@ src/b.ts",
      "     +unchanged",
      "    -+old line b",
      "    ++new line b",
    ].join("\n");
    expect(postProcessRangeDiff(input)).toMatchInlineSnapshot(`
			" ## src/a.ts ##
			 @@ src/a.ts
			-old line a
			+new line a
			 ## src/b.ts ##
			 @@ src/b.ts
			 unchanged
			-old line b
			+new line b"
		`);
  });

  it("handles new file added in new version", () => {
    const input = [
      "1:  abc ! 1:  def x",
      "    +## src/new.ts (new) ##",
      "    +@@ src/new.ts (new)",
      "    ++export const x = 1;",
      "    ++export const y = 2;",
    ].join("\n");
    expect(postProcessRangeDiff(input)).toMatchInlineSnapshot(`
			"+## src/new.ts (new) ##
			+@@ src/new.ts (new)
			+export const x = 1;
			+export const y = 2;"
		`);
  });

  it("handles file removed in new version", () => {
    const input = [
      "1:  abc ! 1:  def x",
      "    -## src/old.ts ##",
      "    -@@ src/old.ts",
      "    --export const x = 1;",
    ].join("\n");
    expect(postProcessRangeDiff(input)).toMatchInlineSnapshot(`
			"-## src/old.ts ##
			-@@ src/old.ts
			-export const x = 1;"
		`);
  });

  it("filters out metadata section via context trimming", () => {
    const input = [
      "1:  abc ! 1:  def x",
      "     @@ Metadata",
      "      Author: Test <test@test.com>",
      "     ## Commit message ##",
      "        x",
      "     ## src/file.ts ##",
      "     @@ src/file.ts",
      "     +const a = 1;",
      "    -+const b = 2;",
      "    ++const b = 3;",
      "     +const c = 4;",
    ].join("\n");
    expect(postProcessRangeDiff(input)).toMatchInlineSnapshot(`
			" ## src/file.ts ##
			 @@ src/file.ts
			 const a = 1;
			-const b = 2;
			+const b = 3;
			 const c = 4;"
		`);
  });

  it("uses custom context line count", () => {
    const contextBefore = Array.from(
      { length: 5 },
      (_, i) => `     +const line${i + 1} = ${i + 1};`,
    );
    const contextAfter = Array.from(
      { length: 5 },
      (_, i) => `     +const line${i + 7} = ${i + 7};`,
    );
    const input = [
      "1:  abc1234 ! 1:  def5678 x",
      "     ## src/file.ts ##",
      "     @@ src/file.ts",
      ...contextBefore,
      "    -+const changed = old;",
      "    ++const changed = new;",
      ...contextAfter,
    ].join("\n");
    expect(postProcessRangeDiff(input, 1)).toMatchInlineSnapshot(`
			" ## src/file.ts ##
			 @@ src/file.ts
			...
			 const line5 = 5;
			-const changed = old;
			+const changed = new;
			 const line7 = 7;"
		`);
  });

  it("handles two separate change regions in the same file", () => {
    const middle = Array.from({ length: 10 }, (_, i) => `     +const mid${i + 1} = ${i + 1};`);
    const input = [
      "1:  abc ! 1:  def x",
      "     ## src/file.ts ##",
      "     @@ src/file.ts",
      "    -+const first = old;",
      "    ++const first = new;",
      ...middle,
      "    -+const second = old;",
      "    ++const second = new;",
    ].join("\n");
    expect(postProcessRangeDiff(input)).toMatchInlineSnapshot(`
			" ## src/file.ts ##
			 @@ src/file.ts
			-const first = old;
			+const first = new;
			 const mid1 = 1;
			 const mid2 = 2;
			 const mid3 = 3;
			...
			 const mid8 = 8;
			 const mid9 = 9;
			 const mid10 = 10;
			-const second = old;
			+const second = new;"
		`);
  });
});

/**
 * A file whose first `changed` marked lines differ from the base. A later version of a PR carries
 * the earlier changes plus more, which is what makes range-diff pair the two patches.
 */
function body(changed: number): string {
  const marked = [5, 20, 30, 35];
  const lines = Array.from({ length: 40 }, (_, i) => `line ${i}`);
  for (const at of marked.slice(0, changed)) lines[at] = `changed ${at}`;
  return `${lines.join("\n")}\n`;
}

describe("computeIncrementalDiff against a real repository", () => {
  let repo: string;
  let marker: string;
  const identity = ["-c", "user.name=t", "-c", "user.email=t@invalid"];

  function git(...args: string[]): string {
    return execFileSync("git", [...identity, ...args], {
      cwd: repo,
      encoding: "utf8",
      env: { PATH: process.env.PATH ?? "", HOME: repo, GIT_CONFIG_NOSYSTEM: "1" },
    }).trim();
  }

  beforeEach(() => {
    repo = mkdtempSync(join(tmpdir(), "rangediff-real-"));
    marker = join(repo, "..", `${basename(repo)}.marker`);
    git("init", "-q", "-b", "main");
    writeFileSync(join(repo, "f.txt"), body(0));
    git("add", "f.txt");
    git("commit", "-qm", "base");
    git("update-ref", "refs/remotes/origin/main", "HEAD");
    writeFileSync(join(repo, "f.txt"), body(2));
    git("commit", "-qam", "one");
  });

  afterEach(() => {
    rmSync(repo, { recursive: true, force: true });
    rmSync(marker, { force: true });
  });

  it("computes the difference between two versions of a branch", async () => {
    const before = git("rev-parse", "HEAD");
    writeFileSync(join(repo, "f.txt"), body(3));
    git("commit", "-qam", "two");
    const head = git("rev-parse", "HEAD");
    const diff = await computeIncrementalDiff({
      baseBranch: "main",
      beforeSha: before,
      headSha: head,
      cwd: repo,
    });
    expect(diff).toContain("+changed 30");
  });

  it("runs no program that was planted on PATH", async () => {
    const before = git("rev-parse", "HEAD");
    writeFileSync(join(repo, "f.txt"), body(3));
    git("commit", "-qam", "two");
    const head = git("rev-parse", "HEAD");
    const planted = join(repo, "bin");
    mkdirSync(planted);
    for (const name of ["sh", "git", "mktemp", "rm"])
      writeFileSync(join(planted, name), `#!/bin/sh\necho ${name} >> '${marker}'\nexit 1\n`, {
        mode: 0o755,
      });
    vi.stubEnv("PATH", `${planted}:${process.env.PATH ?? ""}`);
    try {
      const diff = await computeIncrementalDiff({
        baseBranch: "main",
        beforeSha: before,
        headSha: head,
        cwd: repo,
      });
      expect(existsSync(marker)).toBe(false);
      expect(diff).toContain("+changed 30");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("does not run a textconv driver the repository's own config names", async () => {
    const before = git("rev-parse", "HEAD");
    writeFileSync(join(repo, "f.txt"), body(3));
    git("commit", "-qam", "two");
    const head = git("rev-parse", "HEAD");
    // an attributes file in the tree and a driver in .git/config: what a planted pair looks like
    writeFileSync(join(repo, ".gitattributes"), "* diff=x\n");
    git("config", "diff.x.textconv", `sh -c 'touch ${marker}; cat "$0"'`);
    // control: git itself does run it, so the absence below means something
    git("diff", "--no-color", before, head);
    expect(existsSync(marker)).toBe(true);
    rmSync(marker);

    const diff = await computeIncrementalDiff({
      baseBranch: "main",
      beforeSha: before,
      headSha: head,
      cwd: repo,
    });
    expect(diff).toContain("+changed 30");
    expect(existsSync(marker)).toBe(false);
  });

  it("does not run a textconv driver named from .git/info/attributes", async () => {
    const before = git("rev-parse", "HEAD");
    writeFileSync(join(repo, "f.txt"), body(3));
    git("commit", "-qam", "two");
    const head = git("rev-parse", "HEAD");
    // attributes outside the tree, which an empty --attr-source does not replace
    writeFileSync(join(repo, ".git", "info", "attributes"), "* diff=x\n");
    git("config", "diff.x.textconv", `sh -c 'touch ${marker}; cat "$0"'`);
    git("diff", "--no-color", before, head);
    expect(existsSync(marker)).toBe(true);
    rmSync(marker);

    const diff = await computeIncrementalDiff({
      baseBranch: "main",
      beforeSha: before,
      headSha: head,
      cwd: repo,
    });
    expect(diff).toContain("+changed 30");
    expect(existsSync(marker)).toBe(false);
  });

  it("does not run a git that is only on PATH when a path is given", async () => {
    const decoy = join(repo, "decoy");
    mkdirSync(decoy);
    writeFileSync(join(decoy, "git"), `#!/bin/sh\ntouch ${marker}\nexit 1\n`, { mode: 0o755 });
    const oldPath = process.env.PATH;
    const before = git("rev-parse", "HEAD");
    process.env.PATH = `${decoy}:${oldPath}`;
    try {
      const real = execFileSync("sh", ["-c", `PATH='${oldPath}' command -v git`], {
        encoding: "utf8",
      }).trim();
      await computeIncrementalDiff({
        baseBranch: "main",
        beforeSha: before,
        headSha: before,
        gitPath: real,
        cwd: repo,
      });
    } finally {
      process.env.PATH = oldPath;
    }
    expect(existsSync(marker)).toBe(false);
  });
});
