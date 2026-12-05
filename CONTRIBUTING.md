# Contributing to the ArkWarden packages

By participating in this project you agree to abide by the
[Code of Conduct](CODE_OF_CONDUCT.md).

## Contributor License Agreement (required)

All contributions are accepted under the [Contributor License Agreement](CLA.md).
The packages are **AGPL-3.0-or-later today, with commercial licensing available** —
that model only holds if the Project Owner can relicense every contribution, which
is exactly the right the CLA grants. A plain DCO sign-off is _not_ sufficient: it
attests you had the right to submit, but does not grant the relicensing rights.

Signing is automated by the **CLA Assistant** workflow
([`.github/workflows/cla.yml`](.github/workflows/cla.yml)): on your first PR the
`CLA Assistant` status check asks you to sign by commenting

> I have read the CLA Document and I hereby sign the CLA

once — that covers all your future PRs, and the check can't go green (so the PR
can't merge) until you do. See [`CLA.md`](CLA.md) for the full agreement.

## Development setup

This is a pnpm workspace on **Node 24** and **pnpm 11** (enforced by `engines` and
the `packageManager` pin in [`package.json`](package.json)). Use Corepack so the
right pnpm is selected automatically:

```bash
corepack enable
pnpm install --frozen-lockfile
```

[`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md) explains how the repository is
organised and what belongs in a package. Read it before extracting or adding a
module: a module belongs here only if it is domain-free and has a second
consumer.

## Submitting a change

1. Fork the repo and create a feature branch.
2. Make your change. Match the surrounding code and keep the diff minimal and
   scoped to one concern (and, where you can, to one package).
3. Ship new behaviour with a test, next to its source. Don't weaken or delete a
   test to go green. The `sandbox` and `ci` tests start real subprocesses on
   purpose; don't replace them with mocks.
4. Run the same checks CI does:

   ```bash
   pnpm lint:ci
   pnpm typecheck
   pnpm test:run
   pnpm build
   pnpm check:packages   # publint and attw on the packed tarballs, after build
   ```

5. Use a [Conventional Commits](https://www.conventionalcommits.org) prefix on your
   commits and PR title, with the package name as the scope (for example
   `fix(sandbox): ...`). [`.github/COMMIT_CONVENTION.md`](.github/COMMIT_CONVENTION.md)
   has the details.
6. Open the PR and sign the CLA when prompted.

Two gates that aren't a command: **never commit credentials, tokens, or customer
data** (in code, tests, or fixtures), and **never weaken a guardrail to make a
feature work**. The sandbox boundary is security-critical; see
[`AGENTS.md`](AGENTS.md) for the properties that are easy to lose in a refactor.

## Releases and the changelog

Releases are automated. release-please reads the Conventional Commit subjects on
`main`, derives each package's version and opens one grouped release PR; merging
it cuts the tags and publishes the released packages to npm. So your prefix
decides both the changelog section and the version bump, and the PR-title check
enforces the format. See [`docs/RELEASING.md`](docs/RELEASING.md).

**Don't hand-edit a `version`, a `CHANGELOG.md` or `.release-please-manifest.json`
in a feature PR.** release-please owns them.

A change here has no effect on a consumer until it is published and the consumer
bumps its range, so allow for that round trip.

## Pinning GitHub Actions

Pin every third-party action to a **full commit SHA** with a trailing version
comment, never a moving tag:

```yaml
- uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
```

A SHA can't be force-moved; a tag can. CI runs pinact and zizmor over the
workflows and fails a PR that breaks either.

## Reporting security issues

Don't open a public issue. Follow [`SECURITY.md`](SECURITY.md).
