# arkwarden-packages — the shared `@arkwarden/*` scope

Node **24**, pnpm **11**, TypeScript **7.0.2**, Biome, Vitest. One repo, eight packages
(`core`, `sandbox`, `ci`, `attest`, `models`, `crosswalk`, `policy-spec`, `report-contract`),
one publish workflow, published to the public npm registry under the `@arkwarden` scope.

[docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) is the real reference: the extraction rules, the registry/auth setup,
and the consumption rules. Read
it before extracting anything. This file is only what an agent must know before editing.

## Gates

```bash
pnpm lint:ci && pnpm typecheck && pnpm test:run && pnpm build
```

That mirrors CI (`.github/workflows/ci.yml`, which runs `test:coverage`). `build` is the publish
gate — a package that doesn't emit doesn't ship.

**CI runs `lint:ci`** (lint and formatting) over the whole tree, which reports nothing today, so
`pnpm lint:fix` and `pnpm format` are safe on a changed file and a no-op elsewhere (`.gitattributes`
sets `eol=lf`). Keep it that way: format the files you change.

Tests live beside their sources in `packages/*/src/**`, so they are linted and typechecked like
everything else. `sandbox` and `ci` spawn **real subprocesses** in their tests, on purpose —
timeout, output-cap, signal-delivery and secret-stripping behaviour only exists at the real
process boundary, and mocking it would test the mock.

## A change here is INERT in consumers until it is published and the version bumped

`arkwarden-refactor` and `arkwarden-cloud` resolve `@arkwarden/*` from
npm as ordinary semver ranges. **There is no workspace link.** Editing a file here
changes nothing in a sibling checkout until release-please cuts a version and the consumer's
range picks it up — budget that round trip before promising a consumer-side fix.

To develop against unreleased changes, temporarily flip the consumer's specifier to
`link:../arkwarden-packages/packages/<name>` — but never commit that.

## release-please owns every version

Never hand-edit `version` in a `package.json`, a `CHANGELOG.md`, or
`.release-please-manifest.json`. Conventional-Commit prefixes derive the versions; merging the
grouped release PR cuts the tags and `.github/workflows/release.yml` publishes each released
package with the job's own `GITHUB_TOKEN`. No npm account is involved.

Dependabot is on (`.github/dependabot.yml`, added in #23): every Monday it opens one grouped PR for
npm minor and patch bumps and one for the pinned GitHub Actions, titled `build(deps): ...` and
`ci(deps): ...` to satisfy `pr-title.yml`. A 7-day cooldown (14 for minors, 30 for majors) holds
back fresh releases. Majors come as separate PRs; `typescript` is pinned exactly and bumped by hand. pnpm
11's 24h `minimumReleaseAge` in `pnpm-workspace.yaml` also applies to every install, so a freshly
published version cannot be resolved until it has soaked for a day.

## The guardrail boundary is security-critical

An LLM writes and executes code inside `sandbox`, in customer CI. Two properties are load-bearing
and easy to lose in a refactor:

- **`globToRegex` has ONE definition.** It is embedded VERBATIM into the standalone gate scripts
  via `Function.prototype.toString`, so the push-time and write-time gates compile identical
  regexes. A second copy is a hole, not duplication. The same goes for the path handling around
  it in `pathMatch.ts` (normalisation, deny-list case, deepest-ancestor `realpath`): each function
  is self-contained and takes the glob compiler or the file system as an argument, so it embeds
  without naming a binding a bundler might rename.
- **`publishWritePolicy` takes its policy as a THUNK**, so the caller's derivation runs inside
  the same try/catch as the write. It is best-effort by design and degrades to "no policy
  published", which is only safe because the caller's push-time gates still fail closed.
- **`WRITE_GATE_HELPERS_SOURCE` is source text, and `writeGateSource.test.ts` executes it** by
  materialising the emitted helpers as a real module. Nothing else runs that code in this repo,
  so a change to the template that only reads right is untested until that suite runs — and a
  throw inside the emitted gate is the one outcome that is neither a refusal nor an allow (a
  string-typed `allowed` used to do exactly that, in the refusal message). `nativeFsDenies.test.ts`
  likewise asserts every `.git` exec surface by name for both agent dialects.

The policy *mechanism* is generic and lives here; the policy *content* (`buildWritePolicy`,
`gateServer`, `claudePretoolGate`) is product-bound and stays in the Action. Don't compress that
line.

## The extraction rules

1. **A module belongs here only if it is domain-free** — it would read identically to someone who
   has never heard of Terraform. Anything naming a resource type, a plan, a mode verb or a
   compliance framework stays in the product.
2. **Extract on first real need by a second consumer, never speculatively.** A package with one
   consumer is a fork with extra steps.
3. **The consumer migrates in the same change** that deletes its own copy. Two live
   implementations of the same sandbox is precisely the failure this repo exists to prevent.
4. **Every extraction is behaviour-preserving.** Tests move with the code.
5. **Brand constants become parameters.** No module here reads a product name or an
   `ARKWARDEN_*` env var; the parameters that replaced them are named in each module's docblock.
6. **Target the TypeScript version every consumer can compile.** Don't adopt `tsgo`-only
   behaviour before every consumer can follow.

Don't add a stub or a re-export to make the extraction set look complete — README's step-8
section records why there is no `cloud` package, and that reasoning should not be re-litigated by
creating one.

## Cross-package imports resolve to SOURCE, and the mapping is declared twice

Both declarations are deliberate — see "Local development" in docs/DEVELOPMENT.md for the full reasoning:

- `paths` in the **root `tsconfig.json`** (typecheck-only). It must NOT move to
  `tsconfig.base.json`, which the per-package build configs extend: a source mapping there drags
  a dependency's files into the consumer's program, outside its `rootDir`, and the emit fails
  (TS6059).
- `resolve.alias` in **`vitest.config.ts`** — not the `@arkwarden/source` export condition,
  because Vitest externalizes workspace-linked dependencies and hands them to Node's resolver,
  which never sees `resolve.conditions`.

TypeScript 7 removed `baseUrl`, so `paths` targets are relative to the config declaring them.

## Consumption style (enforce it here too)

Import by per-module subpath, not the barrel — `@arkwarden/core/retry`, not
`@arkwarden/core`. `vi.mock` names one module: two barrel mocks in a test file collide on a
single specifier and the second factory silently wins.

**Do not re-export a package module from a local file just to rename it.** A file whose only
content is `export { x } from "@arkwarden/core/x"` hides which dependency a module really
has and gives shared behaviour a second place to drift into.

## Watch the hyphen when scripting over package names

`@arkwarden/([a-z]+)` does not match `policy-spec` or `report-contract`, and fails silently
by skipping them rather than erroring. This has bitten twice. Use `([a-z-]+)` (or an explicit
list) in any script, codemod or grep that enumerates the scope.
