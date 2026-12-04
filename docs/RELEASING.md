# Releasing @arkwarden/* packages

How the eight packages (`core`, `sandbox`, `ci`, `attest`, `models`, `crosswalk`,
`policy-spec`, `report-contract`) get
versioned and published to the public npm registry, which credentials that needs, and
how to recover a partial release.

## The pipeline (`.github/workflows/release.yml`)

1. **release-please** (every push to `main`) — derives each package's version
   from Conventional Commit types (`feat` = minor pre-1.0 bump-patch, `fix` =
   patch; the SCOPE should be the package name) and keeps one grouped release
   PR open. Merging it cuts one tag per released package
   (`<pkg>-vX.Y.Z`) and the GitHub Releases.
2. **publish** — one matrix job per released package: build the whole
   workspace, `pnpm pack` (which rewrites `workspace:^` to the concrete
   published version and applies `publishConfig.exports`), then
   `npm publish <tarball> --provenance --access public` to `registry.npmjs.org`,
   authenticated by npm trusted publishing (OIDC, `id-token: write`). A version
   npm already has is skipped.
3. **dispatch-catalog-drift** — when the release includes `packages/models`,
   POSTs to the Action repo's "Catalog drift" workflow so the moved model
   catalog still gets its live-alias validation immediately.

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

## Before merging the release PR: run `pnpm test:run` from the full workspace

CI runs the suite on a standalone checkout, where the sibling repos are absent —
so every cross-repo contract test **skips**, visibly but harmlessly. Three tests
read a sibling checkout, and they are the strongest pins the packages have:

| Test | Reads | Asserts |
|---|---|---|
| `core/adoption.contract.test.ts` | the source dirs of all five siblings | every public module has an importer somewhere — a module published to every consumer and imported by none is the duplication extraction rule 3 exists to prevent |
| `crosswalk/frameworks.test.ts` | each sibling's `contracts/frameworks.json` | the registry still carries every pinned framework, field for field |
| `policy-spec/spec.test.ts` | each sibling's `contracts/policy-rule-selftest.json` | validity and self-test verdicts still agree with both consumers |

All three gate on `existsSync` and skip via `describe.skipIf` / `it.skipIf`, so
they report as skipped rather than failing in standalone CI.

**The adoption guard is stricter than the other two.** Its positive directions
run against whatever subset is present, but the orphan check — the one that
catches an unadopted module — needs ALL FIVE of `arkwarden-refactor`,
`arkwarden-cloud`, `arkwarden-mcp`, `arkwarden-proxy` and `whetstone-action`
checked out, and names the missing ones in its own skip message. One of those
(`whetstone-action`) is local-only with no remote, so that check can run nowhere
except a full workspace machine.

(`core/errors.contract.test.ts` and `sandbox/glob.contract.test.ts` are contract
tests too, but they read only THIS repo's `contracts/` copies — the byte-compare
against the sibling copy is on the consumer side, in `arkwarden-cloud`. They run
everywhere and need no workspace.)

The skip is deliberate — a contract test that fails for want of a checkout
would make standalone CI useless. The cost is that green CI on the release PR
does not mean the consumers were checked. On a workspace machine (siblings
checked out beside this repo) the same command runs them for real, and that is
the only place it ever happens. Do it before merging, not after: a published
version cannot be unpublished, only superseded.

## Secrets this repo uses

| Secret | What it is | Used by | If missing/expired |
|---|---|---|---|
| `RELEASE_PLEASE_TOKEN` | The shared release-automation PAT (below) | release-please tagging | Normal releases work (falls back to `GITHUB_TOKEN`); RETRIES after further pushes 403 |
| `ACTION_REPO_DISPATCH_TOKEN` | Same PAT (Actions R/W leg) | catalog-drift cross-repo dispatch (`GITHUB_TOKEN` cannot cross repos) | Job warns and exits 0; the Action repo's daily schedule still covers drift |

Publishing needs **no long-lived secret** once trusted publishing is set up (below).
`NPM_TOKEN` is an optional bootstrap secret: when it is set the publish job uses it,
when it is unset the job authenticates through OIDC.

| Secret | What it is | Used by | If missing |
|---|---|---|---|
| `NPM_TOKEN` | npm granular access token, read and write on the `@arkwarden` scope, bypassing 2FA | first publish of each package only | OIDC trusted publishing is used |

## First publish and trusted publishing

A trusted publisher can only be added to a package that already exists on npm, so
the first publish of each package needs a token:

1. Create a granular access token on npmjs.com (Access Tokens → Generate New
   Token → Granular): packages and scopes `@arkwarden` with **Read and write**,
   "Bypass two-factor authentication" ticked, short expiry. Store it as the
   secret `NPM_TOKEN` on the `npm` environment (main only), not the repository.
2. Run the recovery lever (below) with all eight paths to publish the tagged
   `0.1.0` versions with provenance.
3. For each package on npmjs.com (Settings → Trusted Publisher → GitHub Actions):
   organization or user `arkwarden-io`, repository `arkwarden-packages`,
   workflow filename `release.yml`, environment `npm`.
4. Delete the `NPM_TOKEN` secret and revoke the token. From then on every publish
   goes through OIDC.

## The shared release-automation PAT

One fine-grained PAT backs both secrets here plus the Action repo's
`RELEASE_PLEASE_TOKEN`. Scopes: resource owner `arkwarden-io`; repositories
`arkwarden-refactor` + `arkwarden-packages`; permissions Contents R/W,
Pull requests R/W, Workflows R/W, Actions R/W. Rationale, rotation steps and
the `GITHUB_TOKEN` head-commit limitation it works around:
`arkwarden-refactor/docs/RELEASING.md` (the fuller write-up).

## Recovery: the `workflow_dispatch` lever

Re-runs the publish matrix for already-tagged versions when the automated path
was interrupted, and publishes versions that were tagged before they reached npm:

```sh
gh workflow run release.yml --repo arkwarden-io/arkwarden-packages \
  -f 'paths=["packages/core","packages/models"]'
```

A version npm already has is skipped, so re-running a partly published release is safe. **Quoting caveat**: dispatch from bash or the Actions tab.
PowerShell 5.1 mangles the embedded JSON quotes (it silently strips them, the
input arrives invalid, and the run fails before any job starts); from
PowerShell, pipe JSON via stdin to `gh workflow run --json` instead.

## Consumers

- **`arkwarden-refactor`** and every other consumer install the packages from
  the public npm registry: no registry mapping, token or access grant is needed,
  in CI or locally.

- **`arkwarden-cloud`** IS a consumer. It used to mirror the shared functions it
  needed rather than depend on a private registry; it now declares `core`,
  `sandbox`, `crosswalk`, `policy-spec` and `report-contract` as
  ordinary dependencies (not `attest`), so a release here reaches it the same way it reaches
  the action — on its own range bump (see `contracts/README.md`).
