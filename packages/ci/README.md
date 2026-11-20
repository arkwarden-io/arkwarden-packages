<!-- markdownlint-disable MD013 MD060 -->

# `@infraweaver-io/ci`

Git diff primitives, ASKPASS git auth and the progress-comment lifecycle. The diff primitives were
deliberately the pilot: the module set that proved the repo layout, versioning, publish and consume
workflow before anything with a wider blast radius moved.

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

## Seams

What a consumer injects. Nothing here reads a product name or an `INFRAWEAVER_*` env var.

| Seam | Consumer supplies |
|---|---|
| `resolveGit()` | Call once at startup, **before any agent code runs**: it pins the git binary's path and SHA-256, and `$git` / `verifiedGitPath()` throw until it has, or if the binary changes afterwards |
| `startGitAuthServer(tmpdir, { userAgent })` | A private temp dir for the per-call askpass scripts, and a **required** `User-Agent` for the tamper-trap token-revocation call — it names the calling product to GitHub, so it is never defaulted. The revocation honours `GITHUB_API_URL` (GHES), falling back to `api.github.com` |
| `setGitAuthServer(server)` | The started server, once; `$git` throws until it is set |
| `$git` / `$gitFetchWithDeepen` `options` | `token` per call (never held in subprocess env), optional `cwd`, and `disableHooks` — leave it at its default `true` unless the operator has granted full trust |
| `computeIncrementalDiff({ …, exec })` | Optional shell primitive (defaults to `sandbox`'s `$`), so a host wrapper or test mock around `$` is not bypassed |
| progress-comment `ctx` | `{ octokit, owner, repo }`. `octokit` is structural — any client exposing the eight `rest.issues` / `rest.pulls` comment methods used (create/get/update/delete on each), so `@octokit/*` is not a dependency |

## What the git guards cover, and what they do not

- **The binary check covers one file.** `resolveGit()` fingerprints the `git` executable, and
  `verifiedGitPath()` / `$git` re-hash it before every call. The rest of git's exec path is NOT
  checked: `git-remote-https` (the helper that actually sends the credential), the other
  `libexec/git-core` programs and the shared libraries they load. An attacker who can replace
  `git` can replace those, so treat this as a guard against a swapped `git` on `PATH`, not
  against a compromised runner image.
- **A revoked askpass code is a tripwire by design.** Any request for a revoked code within 60 seconds
  of its revocation revokes the run's token, so a single local request ends the run. That is
  deliberate: a replay means something other than the git child held the code. A request while the
  code is still active returns the token with no alarm, and the per-call script holding the code is
  readable by the same OS user for the length of the call. The design relies on the child running
  as the only same-user process that could ask, and on `$git` calls being short-lived.

Logging goes through `@infraweaver-io/core/logger`, so the host's `setLogger` covers this package
too. The one exception is `createLeapingProgressComment`'s review-reply fallback, which uses
`console.warn` because it also runs outside Actions, where an Actions-flavoured `log.warning` would emit a `::warning::`
annotation.

## Step 5 status — auth and comment lifecycle EXTRACTED; composition stays put

`gitAuth.ts`, `gitAuthServer.ts` and `progressComment.ts` landed here (the table above).
`github.ts` · `token.ts` · `ghaCore.ts` · `prSummary.ts` · `body.ts` · `leapingComment.ts` ·
`annotations.ts` remain in `infraweaver-action` **deliberately**, on the cut line decided up
front: comment **lifecycle and auth** move; comment **composition** — what the comment actually
says — stays per-product.
