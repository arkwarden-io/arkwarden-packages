# Releasing @infraweaver-io/* packages

How the eight packages (`core`, `sandbox`, `ci`, `attest`, `models`, `crosswalk`,
`policy-spec`, `report-contract`) get
versioned and published to GitHub Packages, which credentials that needs, and
how to recover a partial release.

## The pipeline (`.github/workflows/release.yml`)

1. **release-please** (every push to `main`) — derives each package's version
   from Conventional Commit types (`feat` = minor pre-1.0 bump-patch, `fix` =
   patch; the SCOPE should be the package name) and keeps one grouped release
   PR open. Merging it cuts one tag per released package
   (`<pkg>-vX.Y.Z`) and the GitHub Releases.
2. **publish** — one matrix job per released package: build the whole
   workspace, `pnpm publish --access restricted` to `npm.pkg.github.com`,
   authenticated by the job's own `GITHUB_TOKEN` (`packages: write`). pnpm
   rewrites `workspace:^` to the concrete published version on pack.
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
catches an unadopted module — needs ALL FIVE of `infraweaver-action`,
`infraweaver-ui`, `infraweaver-mcp`, `infraweaver-proxy` and `whetstone-action`
checked out, and names the missing ones in its own skip message. One of those
(`whetstone-action`) is local-only with no remote, so that check can run nowhere
except a full workspace machine.

(`core/errors.contract.test.ts` and `sandbox/glob.contract.test.ts` are contract
tests too, but they read only THIS repo's `contracts/` copies — the byte-compare
against the sibling copy is on the consumer side, in `infraweaver-ui`. They run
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

Publishing itself needs **no secret** — the workflow's `GITHUB_TOKEN` is the
only credential involved.

## The shared release-automation PAT

One fine-grained PAT backs both secrets here plus the Action repo's
`RELEASE_PLEASE_TOKEN`. Scopes: resource owner `infraweaver-io`; repositories
`infraweaver-action` + `infraweaver-packages`; permissions Contents R/W,
Pull requests R/W, Workflows R/W, Actions R/W. Rationale, rotation steps and
the `GITHUB_TOKEN` head-commit limitation it works around:
`infraweaver-action/docs/RELEASING.md` (the fuller write-up).

## Recovery: the `workflow_dispatch` lever

Re-runs the publish matrix for already-tagged versions when the automated path
was interrupted:

```sh
gh workflow run release.yml --repo infraweaver-io/infraweaver-packages \
  -f 'paths=["packages/core","packages/models"]'
```

Publishing an already-published version fails that matrix leg with a registry
conflict — harmless. **Quoting caveat**: dispatch from bash or the Actions tab.
PowerShell 5.1 mangles the embedded JSON quotes (it silently strips them, the
input arrives invalid, and the run fails before any job starts); from
PowerShell, pipe JSON via stdin to `gh workflow run --json` instead.

## Consumers

- **`infraweaver-action`** installs the packages in CI with its own
  `GITHUB_TOKEN` — that works because each package grants that repo **Read**
  under Package settings → **Manage Actions access** (packages are
  `--access restricted`; grant access there for any new consuming repo).
- **Local dev** needs a **classic** PAT with only `read:packages` in
  `~/.npmrc` (GitHub Packages' npm endpoint does not accept fine-grained
  PATs):

  ```ini
  @infraweaver-io:registry=https://npm.pkg.github.com
  //npm.pkg.github.com/:_authToken=<classic PAT>
  ```

- **`infraweaver-ui`** IS a consumer. It used to mirror the shared functions it
  needed rather than depend on the restricted registry; it now declares `core`,
  `sandbox`, `crosswalk`, `policy-spec` and `report-contract` as
  ordinary dependencies (not `attest`), so a release here reaches it the same way it reaches
  the action — on its own range bump (see `contracts/README.md`).
