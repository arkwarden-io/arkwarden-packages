# Releasing @infraweaver-io/* packages

How the five packages (`core`, `sandbox`, `ci`, `attest`, `models`) get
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
  `sandbox`, `attest`, `crosswalk`, `policy-spec` and `report-contract` as
  ordinary dependencies, so a release here reaches it the same way it reaches
  the action — on its own range bump (see `contracts/README.md`).
