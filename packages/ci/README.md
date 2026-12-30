# @arkwarden/ci

Building blocks for code-review automation on GitHub: incremental diffs between two versions of a pull request, tracking of which lines of a diff have been read, git authentication that keeps tokens out of the environment, and progress comments.

## Install

```sh
npm install @arkwarden/ci
```

Requires Node.js 24 or later and `git` on the path. The package is ESM only and ships its own TypeScript declarations. It depends on `@arkwarden/core` and `@arkwarden/sandbox`.

## Entry points

There is no root import. Import each module by its subpath, for example `@arkwarden/ci/rangeDiff`.

| Subpath | Provides |
| --- | --- |
| `@arkwarden/ci/rangeDiff` | `computeIncrementalDiff`, which shows what changed between two versions of a pull request. |
| `@arkwarden/ci/diffCoverage` | Tracking of which lines of a diff file have been read, with a per-file breakdown. |
| `@arkwarden/ci/gitAuth` | `$git`, which runs authenticated `git fetch` and `git push` without putting the token in the environment. |
| `@arkwarden/ci/gitAuthServer` | The local server that hands the token to git for the duration of one call. |
| `@arkwarden/ci/progressComment` | Create, read, update and delete a progress comment on an issue, pull request or review thread. |

## Usage

Compute what changed between two pushes to a pull request:

```ts
import { computeIncrementalDiff } from "@arkwarden/ci/rangeDiff";

const diff = await computeIncrementalDiff({
  baseBranch: "main",
  beforeSha: "1111111111111111111111111111111111111111",
  headSha: "2222222222222222222222222222222222222222",
});

if (diff === null) {
  // Not available (for example a missing commit): fall back to the full diff.
} else {
  console.log(diff);
}
```

Authenticate a fetch and a push with a short-lived token:

```ts
import { $git, resolveGit, setGitAuthServer } from "@arkwarden/ci/gitAuth";
import { startGitAuthServer } from "@arkwarden/ci/gitAuthServer";

resolveGit(); // once, at start-up, before any untrusted code runs

const server = await startGitAuthServer("/tmp/run", { userAgent: "my-tool/1.0" });
setGitAuthServer(server);

const token = process.env.GITHUB_TOKEN ?? "";
await $git("fetch", ["origin", "main"], { token, cwd: "/work/project" });
await $git("push", ["-u", "origin", "feature"], { token, cwd: "/work/project" });

await server.close();
```

## API reference

`rangeDiff`

- `computeIncrementalDiff({ baseBranch, beforeSha, headSha, exec? })` returns the change between two versions of a pull request, or `null` when it cannot be computed.
- `postProcessRangeDiff(raw, contextLines?)` turns raw `git range-diff` output into that diff.

`diffCoverage`

- `createDiffCoverageState({ diffPath, totalLines, toc, content?, previous? })` starts tracking a diff file described by a table of contents.
- `recordDiffReadFromToolResult({ state, toolName, input, output, cwd })` records the lines of the diff file that a successful read or shell call returned, and returns whether any counted. It needs `content`.
- `recordDiffReadFromToolUse({ state, toolName, input, cwd })` records a read from its arguments, for a state without `content`. With `content` it records nothing.
- `getDiffCoverageBreakdown({ state })` returns covered and unread ranges, in total and per file.
- `renderDiffCoverageBreakdown({ diffPath, breakdown })` formats that breakdown as text.
- `parseDiffTocEntries`, `countLines`, `countLinesInRanges` and `DEFAULT_READ_LIMIT` are the supporting helpers.

`gitAuth`

- `resolveGit()` locates and fingerprints the git binary and its remote helpers.
- `verifiedGitPath()` returns the git path after re-checking the fingerprint.
- `setGitAuthServer(server)` installs the server that `$git` uses.
- `$git(subcommand, args, options)` runs `fetch` or `push` with a token. Options are `token`, `cwd`, `disableHooks`, `allowedHost`, `gitConfig` and `timeoutMs`.
- `$gitFetchWithDeepen(args, options, label?)` runs a fetch and retries once with `--deepen` if a shallow clone lacks the history.
- `DEFAULT_GIT_TIMEOUT_MS` is the default call timeout.

`gitAuthServer`

- `startGitAuthServer(tmpdir, { userAgent })` starts the localhost server and returns a `GitAuthServer`.
- `defaultGitHost()` returns the host the askpass script answers for when none is named.

`progressComment`

- `createProgressComment(ctx, target, body)`, `getProgressComment`, `updateProgressComment` and `deleteProgressCommentApi` manage the comment. `ctx` holds an Octokit-compatible client plus `owner` and `repo`.
- `parseProgressComment(raw)` turns a stored `{ id, type }` pair into a `ProgressComment`, or `undefined` if it is malformed.

## Notes

- `$git` supports only `fetch` and `push`. Each call writes a one-off `GIT_ASKPASS` script that fetches the token from a localhost server over a code valid only while that call runs. The token never appears in the child's environment or arguments.
- The askpass script answers only for one host, over https. By default that is the host of `GITHUB_SERVER_URL`, or `github.com`. Set `allowedHost` to change it.
- Scripts are written to a private directory (`server.scriptDir`, name prefix `ASKPASS_DIR_PREFIX`) made under the `tmpdir` you pass and removed by `close()`. A script holds a live code, so pass a `tmpdir` that is not the agent's HOME and add `harnessPrivateDirDenyClaude(tmpdir, ASKPASS_DIR_PREFIX)` to the native-tool denies.
- A request that replays a code after its call has finished is treated as tampering, and the server revokes the underlying GitHub installation token. This is built for GitHub App installation tokens.
- Hooks are disabled for authenticated git calls, those the repository declares as `hook.<name>` included, unless you pass `disableHooks: false`.
- Call `resolveGit` once at start-up. `verifiedGitPath` and `$git` then re-hash the binary and refuse to run if it has changed.
- `computeIncrementalDiff` needs both commits and `origin/<baseBranch>` in the local clone. It compares the net effect of each version, so base-branch changes between pushes do not appear. The output is a range-diff and has no line numbers. It returns `null` for anything that is not a commit hash, and on any git failure, and it logs the reason through `@arkwarden/core/logger`.
- Pass `exec` to `computeIncrementalDiff` to supply your own command runner. `$async` from `@arkwarden/sandbox` fits without an adapter.
- `createProgressComment` for a review-thread reply falls back to an issue comment on the same pull request if the reply fails.
- `recordDiffReadFromToolUse` recognises read calls named `read` or `readFile` (and namespaced forms such as `fs.read`) and reads the path and range from common argument names. Anything else returns `false`, and so does a call that is ambiguous about what it read: two different paths, two different values for one range argument, or a line range together with `offset` or `limit`.
- The git credential state (the pinned git binary and the installed server) is process-wide.

## Versioning

This package follows semantic versioning. While the version is below 1.0.0, a minor release may contain breaking changes, so use a tilde range or an exact version if you need stability.

## Licence

AGPL-3.0-only. See [LICENSE](./LICENSE).
