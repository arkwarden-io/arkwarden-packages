# Releasing @arkwarden/* packages

How the eight packages (`core`, `sandbox`, `ci`, `attest`, `models`, `crosswalk`,
`policy-spec`, `report-contract`) get
versioned and published to the public npm registry, and how to recover a partial
release.

## The pipeline (`.github/workflows/release.yml`)

1. **release-please** (every push to `main`) — derives each package's version
   from Conventional Commit types (`feat` = minor pre-1.0 bump-patch, `fix` =
   patch; the SCOPE should be the package name) and keeps one grouped release
   PR open. Merging it cuts one tag per released package
   (`<pkg>-vX.Y.Z`) and the GitHub Releases.
2. **build** — one job for the whole release: `pnpm install --frozen-lockfile
   --ignore-scripts`, `pnpm build`, then `pnpm pack` per released package (which rewrites
   `workspace:^` to the concrete published version and applies `publishConfig.exports`).
   It holds no `id-token`, no `npm` environment and no `NPM_TOKEN`, so nothing it runs
   (the dependency tree, `tsc`) can mint an npm OIDC token. It uploads the tarballs and a
   checksum file, and passes the checksum file's digest on as a job output.
3. **publish** — one matrix job per released package, in the `npm` environment with
   `id-token: write`. It runs nothing from the repository or its dependencies (no install,
   no build): it downloads the tarballs, checks them against the digest, checks that the
   tarball's name and version are the ones the released commit declares for that path, and
   that it carries no file the released commit's manifest does not list (`files`, plus
   `package.json`, the readme, licence and changelog), then `npm publish <tarball> --provenance --access public --ignore-scripts` to
   `registry.npmjs.org`, authenticated by npm trusted publishing (OIDC). A version npm
   already has is skipped. `test/workflows.contract.test.ts` reads the workflows as YAML and
   fails if a job holding `id-token: write` (set for the job or the whole workflow, however
   it is spelled) uses an action or runs a command that is not on its short allow-list.

   What this does not prove: the `build` job made both the tarballs and the checksum file,
   so a compromised dependency or build step controls the content of `dist/` and the digest
   alike. The digest shows the tarball arrived as `build` made it; the name, version and file
   list checks bound what can be published, not what is inside the files. Closing that gap
   takes a second, independent build that is compared with the first (reproducible builds)
   or a build with no network and fixed dependency sources. Until then, the review of the
   lockfile and of changes to `.github/workflows` (CODEOWNERS) is the control.
4. **dispatch-catalog-drift** — when the release includes `packages/models`,
   triggers the Action repo's "Catalog drift" workflow so the model catalog gets
   its live-alias validation immediately.

## Settings the release depends on (GitHub and npm, not in the repository)

The `github.ref == 'refs/heads/main'` condition in `release.yml` is part of the file a
branch author can edit, and `workflow_dispatch` runs the copy of the workflow on the
chosen ref. It is not an authorization boundary. These settings are:

- **Environment `npm`** (Settings > Environments): deployment branches and tags limited to
  **Selected branches** with the single rule `main`, and at least one required reviewer
  who is not the person who triggered the run. The environment is also what the npm
  trusted publishers require, so a run that cannot enter it cannot publish.
- **Ruleset on `main`**: pull request required, **Require review from Code Owners**
  on (`.github/CODEOWNERS` assigns the workflows, `pnpm-workspace.yaml`, the lockfile
  and this file), force pushes and deletion blocked. Branches that can edit
  `.github/workflows` without review would otherwise be able to dispatch an edited
  `release.yml`; the environment's branch rule is what stops that run.
- **npm trusted publisher**, per package: organization, repository, workflow filename and
  environment only. It carries no branch or tag claim, so the environment above is the
  only thing that restricts the ref.

Check them after any change to the repository's or the environment's settings.

## Breaking changes: one footer per commit

release-please keeps only the **last** `BREAKING CHANGE:` footer of a commit, and it
copies that one into the changelog of every package the commit touched. A squash
merge with six footers therefore documented one of them, under all eight packages.
There is no config switch for this (`changelog-sections` only groups by type), so
the rule is in how the commits are written:

- Split a breaking change by package: one commit per package, scope = the package
  name (`fix(sandbox)!: ...`), so the commit touches only that package's path.
- Put exactly one `BREAKING CHANGE:` footer on it, naming the package and listing
  every break for that package in that one footer (separate them with semicolons).
- When a squash merge would still fold several packages into one commit, put the
  per-package notes in a `BEGIN_COMMIT_OVERRIDE` / `END_COMMIT_OVERRIDE` block in
  the merged PR's body, or correct the generated `CHANGELOG.md` files in the
  release PR before merging it.
- Read the release PR's changelogs before merging: each package's "BREAKING
  CHANGES" list must name only that package's breaks, and all of them.

## The cross-repo contract tests

The `check` CI job runs on a standalone checkout, where the consumer repos are absent, so
the cross-repo contract tests skip there. The `contracts` job in `ci.yml` runs them for
real: it checks out `arkwarden-refactor`, `arkwarden-mcp`, `arkwarden-cloud` and
`arkwarden-proxy` beside this repo and sets `ADOPTION_SIBLINGS_REQUIRED=1`, which turns a
missing sibling into a failure instead of a skip. Four test files read a sibling checkout:

| Test | Reads | Asserts |
|---|---|---|
| `core/adoption.contract.test.ts` | the source dirs of the consumer repos | every public module has an importer somewhere |
| `core/contentHash.contract.test.ts` | `arkwarden-mcp/contracts/content-hash.json` | the signer's copy of the content-hash bundle matches the verifier's byte for byte |
| `crosswalk/frameworks.test.ts` | each sibling's `contracts/frameworks.json` | the registry still carries every pinned framework, field for field |
| `policy-spec/spec.test.ts` | each sibling's `contracts/policy-rule-selftest.json` | validity and self-test verdicts still agree with both consumers |

The job needs the secret `CONTRACTS_READ_TOKEN` (below) because two of the siblings are
private, and it fails without it. It does not run for fork or Dependabot pull requests, which
get no secrets; the push to main runs it for every change. To run the same tests on your
machine, check the four repos out beside this one and run `ADOPTION_SIBLINGS_REQUIRED=1 pnpm
test:run`; without the flag a missing sibling still skips. Do it before merging a release
PR if a contract changed: a published version cannot be unpublished, only superseded.

## Secrets this repo uses

| Secret | Used by | If missing/expired |
|---|---|---|
| `RELEASE_PLEASE_TOKEN` | release-please tagging | Normal releases work (falls back to `GITHUB_TOKEN`); retries after further pushes 403 |
| `CONTRACTS_READ_TOKEN` | the `contracts` CI job: checkout of the private `arkwarden-cloud` and `arkwarden-proxy` | The job fails with an error naming the secret (a fine-grained PAT with read-only Contents on those two repos) |
| `ACTION_REPO_DISPATCH_TOKEN` | catalog-drift cross-repo dispatch | The job warns and exits 0; the Action repo's daily schedule still covers drift |

Publishing needs **no long-lived secret**: every publish authenticates through npm
trusted publishing (OIDC), and the workflow has no token path. A trusted publisher can only
be added to a package that already exists on npm, so the first publish of a NEW package
needs a one-time token: add a temporary step that exports it as `NODE_AUTH_TOKEN` in that
change, and remove the step and the token again once the trusted publisher is configured.

Trusted publisher settings, per package on npmjs.com: organization `arkwarden-io`,
repository `arkwarden-packages`, workflow filename `release.yml`, environment `npm`.

## Recovery: the `workflow_dispatch` lever

Re-runs the publish matrix for already-tagged versions when the automated path
was interrupted, and publishes versions that were tagged before they reached npm:

```sh
gh workflow run release.yml --repo arkwarden-io/arkwarden-packages \
  -f 'paths=["packages/core","packages/models"]' -f ref=core-v0.2.2
```

`ref` is a release tag, and what gets built and published is the commit it points at,
never main's HEAD (an npm version cannot be replaced, so it must carry the code its tag
names). The `resolve` job refuses the run unless that tag is on main's history and, for
every path, the tag of the version it declares at that commit (for example `models-v0.2.2`
for `packages/models`) points at the same commit. Packages from different releases need a
dispatch each.

A version npm already has is skipped, so re-running a partly published release is safe.
**Quoting caveat**: dispatch from bash or the Actions tab. PowerShell 5.1 mangles the
embedded JSON quotes (it silently strips them, the input arrives invalid, and the run
fails before any job starts); from PowerShell, pipe JSON via stdin to
`gh workflow run --json` instead.

## Consumers

Consumers install the packages from the public npm registry: no registry mapping,
token or access grant is needed, in CI or locally. A release here reaches a consumer
on its own range bump (see `contracts/README.md`).
