import { errorMessage } from "@arkwarden/core/errors";
import { log } from "@arkwarden/core/logger";
import {
  $async,
  GIT_CONFIG_ISOLATION_ENV,
  GIT_PROGRAM_PINS,
  gitRepositoryRoot,
} from "@arkwarden/sandbox/shell";
import { requireTrustedBinary, TRUSTED_PATH } from "@arkwarden/sandbox/trustedBinary";
import { verifiedGitPath } from "./gitAuth.ts";

/**
 * The command runner. A structural subset of `@arkwarden/sandbox`'s `$async`, so that
 * function is assignable with no adapter. It is asynchronous because a range-diff of a
 * large pull request can run for minutes, and a synchronous call would hold the whole host
 * for that long.
 *
 * It is INJECTABLE rather than hard-wired because the host owns which shell
 * primitive runs: a consumer that wraps `$async` (for auditing, for a different env
 * policy, or to intercept it in a test) must be able to hand that wrapper in.
 * Hard-wiring the import would silently bypass every such wrapper.
 */
type ShellExec = (
  cmd: string,
  args: string[],
  options?: { log?: boolean; env?: Record<string, string> },
) => Promise<string>;

/** an abbreviated or full object name; anything else could be read by git as an option. */
const SHA_PATTERN = /^[0-9a-f]{7,64}$/i;

/**
 * `git commit-tree` refuses to run without a committer identity, and a CI checkout may
 * have none configured (and the user config is not read here). The synthetic commits are
 * loose objects that are never pushed, so the name carries no meaning.
 */
const SYNTHETIC_IDENTITY: Record<string, string> = {
  GIT_AUTHOR_NAME: "range-diff",
  GIT_AUTHOR_EMAIL: "range-diff@invalid",
  GIT_COMMITTER_NAME: "range-diff",
  GIT_COMMITTER_EMAIL: "range-diff@invalid",
};

type ComputeIncrementalDiffParams = {
  baseBranch: string;
  beforeSha: string;
  headSha: string;
  /** defaults to `$async` from `@arkwarden/sandbox`. */
  exec?: ShellExec | undefined;
  /**
   * The git executable. Defaults to the hash-checked one `resolveGit()` found (see
   * `verifiedGitPath`), and to the one in a root-owned directory when that was never called.
   */
  gitPath?: string | undefined;
  /** the repository to run in; defaults to the process's working directory. */
  cwd?: string | undefined;
};

/** Windows (development) has no root-owned directories to look in, so names go to `PATH` there. */
const POSIX = process.platform !== "win32";

function systemProgram(name: string): string {
  return POSIX ? requireTrustedBinary(name) : name;
}

/**
 * The git to run: the caller's, else the verified one, else the system's when `resolveGit()`
 * never ran; a binary that no longer matches its hash is an error, not a reason to fall back.
 * No program here is looked up on the caller's `PATH`, which can hold a directory the checkout
 * or an agent can write.
 */
function gitToRun(gitPath: string | undefined): string {
  if (gitPath) return gitPath;
  try {
    return verifiedGitPath();
  } catch (err) {
    if (err instanceof Error && err.message.startsWith("git binary not initialized"))
      return systemProgram("git");
    throw err;
  }
}

/** A word for `sh`, single-quoted. The pins are constants, but this does not rely on that. */
function shQuote(word: string): string {
  return `'${word.replaceAll("'", `'\\''`)}'`;
}

/**
 * Every git call of the range-diff runs through this: the program-running keys pinned (the
 * same list `$git` and `gitExec` use) and hooks off, so a `.git/config` an agent wrote cannot
 * make the host run something while it computes a diff.
 */
const GIT_PINS = ["-c", "core.hooksPath=/dev/null", ...GIT_PROGRAM_PINS].map(shQuote).join(" ");

/**
 * computes the incremental diff between two versions of a PR using range-diff
 * on virtual squash commits created via `git commit-tree`.
 *
 * each PR version is squashed into a single synthetic commit (merge-base → tip tree),
 * then range-diff compares those two single-commit ranges. this:
 * - isolates each version's net effect (base branch noise eliminated via per-version merge bases)
 * - avoids commit-matching issues that raw range-diff has with rebases/squashes/reordering
 * - creates only loose git objects, no branches or refs (unlike temp-branch squash approaches)
 *
 * unlike a positional file diff, this output has no line numbers. range-diff compares
 * *patches* (diffs-of-diffs), not file trees — its hunk headers are `@@ file.ts`
 * breadcrumbs, not positional `@@ -X,Y +A,B @@` markers. reconstructing line numbers
 * would require cross-referencing with the v2 diff or content-matching against file
 * trees, both of which are fragile (duplicate lines, hunk boundary shifts after rebase).
 * a structured interdiff approach (diff two parsed patches, compare only +/- keys via Myers)
 * could approximate line numbers but loses semantic precision: range-diff understands patch
 * structure natively (rename detection, hunk-aware matching, dual-prefix inner/outer changes),
 * while flat key-sequence comparison can misalign duplicate lines and can't distinguish
 * "new addition to the PR" from "existing code newly modified by the PR". range-diff is the
 * right abstraction here — the incremental diff answers "how did the changeset evolve?",
 * not "where in the file is this?", and forcing positional line numbers onto it would be
 * semantically misleading.
 *
 * alternatives considered:
 * - plain git diff (two-tree or three-dot): includes base branch changes, no PR isolation
 * - patch-text diffing (interdiff / diff-of-diffs): fragile, hunk offset noise on rebase
 * - range-diff on raw commit ranges: confused by commit reorganization across force-pushes
 */
export async function computeIncrementalDiff(
  params: ComputeIncrementalDiffParams,
): Promise<string | null> {
  const exec = params.exec ?? $async;
  if (!SHA_PATTERN.test(params.beforeSha) || !SHA_PATTERN.test(params.headSha)) {
    log.info("» incremental diff skipped: a PR version is not a commit hash");
    return null;
  }
  try {
    // $1=beforeSha, $2=baseBranch, $3=headSha
    const raw = await exec(
      systemProgram("sh"),
      [
        "-c",
        // $4 is the git to run; `g` is it with the pins. Only the merge-bases are read in the
        // checkout. The commits and the range-diff are made in a fresh, empty git dir that
        // borrows the checkout's objects, so neither its config nor its `info/attributes` (a
        // textconv driver can't be pinned: its name is the repository's) is read; the
        // attributes come from an empty tree, with the system and core.attributesFile ones off.
        `GIT=$4; g() { "$GIT" ${GIT_PINS} "$@"; }; ` +
          'old_base=$(g merge-base "$1" "origin/$2") && ' +
          'new_base=$(g merge-base "$3" "origin/$2") && ' +
          "obj=$(g rev-parse --path-format=absolute --git-path objects) && " +
          "iso=$(mktemp -d) && trap 'rm -rf \"$iso\"' EXIT && " +
          'g init -q --bare --template= "$iso" && ' +
          'export GIT_DIR="$iso" GIT_ALTERNATE_OBJECT_DIRECTORIES="$obj" GIT_ATTR_NOSYSTEM=1 && ' +
          "empty=$(g hash-object -t tree /dev/null) && " +
          'g -c core.attributesFile=/dev/null --attr-source="$empty" range-diff --no-color ' +
          '"$old_base..$(g commit-tree "$1^{tree}" -p "$old_base" -m x)" ' +
          '"$new_base..$(g commit-tree "$3^{tree}" -p "$new_base" -m x)"',
        "--",
        params.beforeSha,
        params.baseBranch,
        params.headSha,
        gitToRun(params.gitPath),
      ],
      {
        log: false,
        ...(params.cwd ? { cwd: params.cwd } : {}),
        env: {
          ...GIT_CONFIG_ISOLATION_ENV,
          ...SYNTHETIC_IDENTITY,
          // what the script runs by name (mktemp, rm) comes from the same directories
          ...(POSIX ? { PATH: TRUSTED_PATH } : {}),
          // the global config, where actions/checkout records safe.directory, is not
          // read; git accepts the setting from the environment's command-scope config.
          GIT_CONFIG_COUNT: "1",
          GIT_CONFIG_KEY_0: "safe.directory",
          GIT_CONFIG_VALUE_0: gitRepositoryRoot(params.cwd ?? process.cwd()),
        },
      },
    );

    return postProcessRangeDiff(raw);
  } catch (e) {
    // info, not debug: with debug the feature can be silently off with nothing in the log
    log.info(`» incremental diff unavailable, falling back to the full diff: ${errorMessage(e)}`);
    return null;
  }
}

function isDiffPrefix(ch: string): boolean {
  return ch === " " || ch === "+" || ch === "-";
}

/**
 * transforms git range-diff output into a clean incremental diff.
 *
 * range-diff content lines have two prefix characters:
 *   1st (outer): range-diff level — space (same in both), + (new only), - (old only)
 *   2nd (inner): original diff level — space (context), + (added), - (removed)
 *
 * stripping the inner prefix produces a standard unified-diff-like output where
 * +/- means "changed between PR versions" rather than "changed vs base branch".
 *
 * uses a streaming approach: a ring buffer of before-context lines is flushed when
 * a change is hit, then afterCount lines of after-context are emitted directly.
 * nearest preceding ## / @@ headers are force-included when outside the context window.
 */
export function postProcessRangeDiff(raw: string, contextLines = 3): string | null {
  if (!raw.trim()) return null;
  if (/^\d+:\s+\w+\s+=\s+\d+:/m.test(raw)) return null;

  type Line = { prefix: string; from: number; to: number; seq: number };

  const beforeBuf: Line[] = [];
  let lastFileHdr: Line | null = null;
  let lastHunkHdr: Line | null = null;
  let fileHdrEmitted = true;
  let hunkHdrEmitted = true;

  let out = "";
  let afterRemaining = 0;
  let lastEmittedSeq = -2;
  let seq = 0;
  let hasChanges = false;

  function emit(line: Line) {
    if (lastEmittedSeq >= 0 && line.seq > lastEmittedSeq + 1) out += `${out ? "\n" : ""}...`;
    out += (out ? "\n" : "") + line.prefix + raw.slice(line.from, line.to);
    lastEmittedSeq = line.seq;
    if (lastFileHdr?.seq === line.seq) fileHdrEmitted = true;
    if (lastHunkHdr?.seq === line.seq) hunkHdrEmitted = true;
  }

  function flushBefore() {
    if (lastFileHdr && !fileHdrEmitted) emit(lastFileHdr);
    if (lastHunkHdr && !hunkHdrEmitted) emit(lastHunkHdr);
    for (const line of beforeBuf) {
      if (line.seq > lastEmittedSeq) emit(line);
    }
    beforeBuf.length = 0;
  }

  let cursor = 0;
  while (cursor < raw.length) {
    const eol = raw.indexOf("\n", cursor);
    const lineEnd = eol === -1 ? raw.length : eol;

    if (raw.charCodeAt(cursor) >= 48 && raw.charCodeAt(cursor) <= 57) {
      cursor = lineEnd + 1;
      continue;
    }

    if (lineEnd - cursor >= 5 && raw.startsWith("    ", cursor)) {
      const prefix = raw[cursor + 4]!;
      if (isDiffPrefix(prefix)) {
        const contentPos = cursor + 5;
        const isOuterChange = prefix !== " ";
        let line: Line;
        let isChange = false;

        if (contentPos >= lineEnd) {
          line = { prefix, from: lineEnd, to: lineEnd, seq };
        } else if (isDiffPrefix(raw[contentPos]!)) {
          isChange = isOuterChange;
          line = { prefix, from: contentPos + 1, to: lineEnd, seq };
        } else {
          line = { prefix, from: contentPos, to: lineEnd, seq };
          if (
            raw.startsWith("## ", contentPos) &&
            !raw.startsWith("## Commit message", contentPos)
          ) {
            lastFileHdr = line;
            fileHdrEmitted = false;
            lastHunkHdr = null;
            hunkHdrEmitted = true;
          } else if (
            raw.startsWith("@@", contentPos) &&
            !raw.startsWith("@@ Metadata", contentPos)
          ) {
            lastHunkHdr = line;
            hunkHdrEmitted = false;
          }
        }

        if (isChange) {
          hasChanges = true;
          flushBefore();
          emit(line);
          afterRemaining = contextLines;
        } else if (afterRemaining > 0) {
          emit(line);
          afterRemaining--;
        } else {
          if (beforeBuf.length >= contextLines) beforeBuf.shift();
          beforeBuf.push(line);
        }

        seq++;
      }
    }

    cursor = lineEnd + 1;
  }

  return hasChanges ? out : null;
}
