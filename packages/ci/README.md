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
| `progressComment` | `ProgressCommentType`, `ProgressComment`, `parseProgressComment`, `getProgressComment`, `updateProgressComment`, `deleteProgressCommentApi`, `CreateProgressCommentTarget`, `createProgressComment` |

`diffCoverage` moved **verbatim** — it had zero internal imports in the action (only `node:path`),
which is what made it the cheapest extraction in the plan and the right thing to move first.

`rangeDiff` now takes its subprocess primitive from `@infraweaver-io/sandbox` (`$async`) and its logger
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
| `resolveGit()` | Call once at startup, **before any agent code runs**: it pins the SHA-256 of the git binary and of the `git-remote-https` / `git-remote-http` helpers git runs to reach a remote, and `$git` / `verifiedGitPath()` throw until it has, or if one of them changes afterwards. Everything is re-hashed on every call. A helper is pinned by the path git runs, so a symlink's own identity and target, where the chain resolves to, and the hash of the file there are all checked; shared libraries, `ssh` and the other programs under git's exec path are not covered |
| `startGitAuthServer(tmpdir, { userAgent })` | A private temp dir for the per-call askpass scripts, and a **required** `User-Agent` for the tamper-trap token-revocation call — it names the calling product to GitHub, so it is never defaulted. The revocation honours `GITHUB_API_URL` (GHES), falling back to `api.github.com` |
| `setGitAuthServer(server)` | The started server, once; `$git` throws until it is set |
| `$git` / `$gitFetchWithDeepen` `options` | `token` per call (never held in subprocess env), optional `cwd`, and `disableHooks` — leave it at its default `true` unless the operator has granted full trust |
| `computeIncrementalDiff({ …, exec })` | Async since a range-diff of a large PR can run for minutes. Optional shell primitive (defaults to `sandbox`'s `$async`, and a function returning a promise of the output), so a host wrapper or test mock around it is not bypassed |
| progress-comment `ctx` | `{ octokit, owner, repo }`. `octokit` is structural — any client exposing the eight `rest.issues` / `rest.pulls` comment methods used (create/get/update/delete on each), so `@octokit/*` is not a dependency |

## What the git guards cover, and what they do not

- **The binary check covers one file.** `resolveGit()` fingerprints the `git` executable, and
  `verifiedGitPath()` / `$git` re-hash it before every call. The rest of git's exec path is NOT
  checked: `git-remote-https` (the helper that actually sends the credential), the other
  `libexec/git-core` programs and the shared libraries they load. An attacker who can replace
  `git` can replace those, so treat this as a guard against a swapped `git` on `PATH`, not
  against a compromised runner image.
- **`$git` ignores the user and system git config, so a proxy or private CA must be passed.** `HTTPS_PROXY`, `HTTP_PROXY`, `ALL_PROXY`, `NO_PROXY` (either case), `GIT_SSL_CAINFO`, `GIT_SSL_CAPATH`, `GIT_PROXY_SSL_CAINFO`, `SSL_CERT_FILE`, `SSL_CERT_DIR` and `CURL_CA_BUNDLE` are copied from the action's own environment. Settings that live only in `~/.gitconfig` or `/etc/gitconfig` (`http.proxy`, `http.sslCAInfo`, …) go through the `gitConfig` option, which accepts only `http.proxy`, `http.proxyAuthMethod`, `http.sslCAInfo`, `http.sslCAPath` and `http.proxySSLCAInfo`. Take them from trusted configuration: a file the agent can write must not choose the proxy or the CA, since the pair can read the token off the wire. `http.sslVerify=true` stays pinned.
- **The askpass host check reads the whole prompt.** It answers only a prompt that is exactly `Username|Password for 'https://[user@]host[:port]'` with a plain host name, and compares the host through the URL parser (`:443` equals none). A prompt that carries a path (git prints one only with `credential.useHttpPath`) is refused.
- **A revoked askpass code is a tripwire by design.** Any request for a revoked code within 60 seconds
  of its revocation revokes the run's token, so a single local request ends the run. That is
  deliberate: a replay means something other than the git child held the code. A request while the
  code is still active returns the token with no alarm, and the per-call script holding the code is
  readable by the same OS user for the length of the call. The design relies on the child running
  as the only same-user process that could ask, and on `$git` calls being short-lived.

Logging goes through `@infraweaver-io/core/logger`, so the host's `setLogger` covers this package
too, including `createProgressComment`'s review-reply fallback. A host that runs outside
Actions installs a logger that does not emit `::warning::` annotations.

## Step 5 status — auth and comment lifecycle EXTRACTED; composition stays put

`gitAuth.ts`, `gitAuthServer.ts` and `progressComment.ts` landed here (the table above).
`github.ts` · `token.ts` · `ghaCore.ts` · `prSummary.ts` · `body.ts` · `leapingComment.ts` ·
`annotations.ts` remain in `infraweaver-action` **deliberately**, on the cut line decided up
front: comment **lifecycle and auth** move; comment **composition** — what the comment actually
says — stays per-product.

## Breaking changes in the next release

These changes were committed as `fix` or `feat` and break callers; they ship together in the next release of `@infraweaver-io/ci`.

- `$git` reads no user or system git configuration (`GIT_CONFIG_GLOBAL`, `GIT_CONFIG_NOSYSTEM`). Settings that lived there (`http.proxy`, `http.sslCAInfo`, `insteadOf` rules) no longer apply; pass proxy and CA settings through the environment or the `gitConfig` option.
- The askpass script answers only a prompt for `https://` and the expected host (`allowedHost`, default the host of `GITHUB_SERVER_URL`), and refuses everything else, including a prompt that carries a path.
- `computeIncrementalDiff` accepts only hexadecimal commit ids (7 to 64 characters) for `beforeSha` and `headSha`; a branch name or `HEAD` now returns `null`.
