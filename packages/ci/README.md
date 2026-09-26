<!-- markdownlint-disable MD013 MD060 -->

# `@infraweaver-io/ci`

Git diff primitives. Step 2 of PACKAGE-EXTRACTION-PLAN.md §5 — and deliberately the pilot: this
is the module set that proves the repo layout, versioning, publish and consume workflow before
anything with a wider blast radius moves.

## What's here now

| Module | Exports |
|---|---|
| `diffCoverage` | `DiffLineRange`, `DiffCoverageState`, `parseDiffTocEntries`, `createDiffCoverageState`, `recordDiffReadFromToolUse`, `getDiffCoverageBreakdown`, `renderDiffCoverageBreakdown`, `countLines`, `countLinesInRanges` |
| `rangeDiff` | `computeIncrementalDiff`, `postProcessRangeDiff` |
| `gitAuth` | `resolveGit`, `verifiedGitPath`, `setGitAuthServer`, `$git`, `$gitFetchWithDeepen` |
| `gitAuthServer` | `GitAuthServer`, `startGitAuthServer` |
| `progressComment` | `ProgressCommentType`, `ProgressComment`, `parseProgressComment`, `getProgressComment`, `updateProgressComment`, `deleteProgressCommentApi`, `CreateProgressCommentTarget`, `createLeapingProgressComment` |

`diffCoverage` moved **verbatim** — it had zero internal imports in the action (only `node:path`),
which is what made it the cheapest extraction in the plan and the right thing to move first.

`rangeDiff` now takes its subprocess primitive from `@infraweaver-io/sandbox` (`$`) and its logger
from `@infraweaver-io/core`, rather than the action's `#app/utils/*`. Behaviour is unchanged: the
same `sh -c` invocation, the same `{ log: false }`, the same swallow-and-return-null on failure.

### Why the two-stage range-diff, in one line

Each PR version is squashed into a synthetic `commit-tree` against its OWN merge base, then the
two single-commit ranges are compared — so base-branch churn is cancelled out and the result
survives force-pushes, rebases and reordering, which raw `git range-diff` on commit ranges does not.

### `DiffLineRange` is the reusable part

`DiffLineRange` and `countLinesInRanges` express "the changed line ranges of a diff" independently
of what a consumer does with them — feed a reviewer, scope a scan, or drive a `--mutate` range on
a mutation-testing engine. That is the general shape; nothing in this module knows about any of
those uses.

## Step 5 status — auth and comment lifecycle EXTRACTED; composition stays put

`gitAuth.ts`, `gitAuthServer.ts` and `progressComment.ts` landed here (the table above).
`github.ts` · `token.ts` · `ghaCore.ts` · `prSummary.ts` · `body.ts` · `leapingComment.ts` ·
`annotations.ts` remain in `infraweaver-action` **deliberately**, on the cut line decided up
front: comment **lifecycle and auth** move; comment **composition** — what the comment actually
says — stays per-product.
