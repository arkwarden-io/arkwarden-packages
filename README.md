<!-- markdownlint-disable MD013 MD033 MD060 -->

# infraweaver-packages

Shared packages under the `@infraweaver-io` scope, hosted on **GitHub Packages**. The
consumer-side reference — which Action modules moved, which deliberately did not, and the seams a
second consumer programs against — is [`docs/SHARED-PACKAGES.md`](../docs/SHARED-PACKAGES.md)
(workspace-level, private).

Node **24**, pnpm **11**, TypeScript **7.0.2**, Biome, Vitest. One repo, eight packages, one publish
workflow.

## The rule

A module belongs here only if it is **domain-free** — it would read identically to someone who has
never heard of Terraform, or of any other product domain. Anything that mentions a resource type, a
plan, a mode verb, or a compliance framework stays in the product. Where a module is 80% generic and
20% domain, the line to cut is named up front; never "extract it and see".

## Packages

All eight are live, `"license": "AGPL-3.0-or-later"` with `publishConfig.access: "restricted"` (see [Licensing](#licensing)). Versions
are the latest published to GitHub Packages (`npm view @infraweaver-io/<name> version`, 2026-11-19);
release-please moves them, so treat this column as a snapshot.

| Package | Published | Contents |
|---|---|---|
| [`@infraweaver-io/core`](packages/core) | 0.1.5 | injectable logger · secret redaction · env filtering · retry · timers · time parsing · package-manager resolution |
| [`@infraweaver-io/sandbox`](packages/sandbox) | 0.1.8 | bounded `spawn` · activity timeout · process-group kill · signal teardown · `$` shell primitive · workspace path confinement · glob matcher · native-FS denies · write-gate source · write-policy publish |
| [`@infraweaver-io/ci`](packages/ci) | 0.1.8 | `diffCoverage` · incremental `rangeDiff` · ASKPASS git auth server · `$git` · progress-comment lifecycle |
| [`@infraweaver-io/attest`](packages/attest) | 0.1.7 | Ed25519 signing · Sigstore keyless · toolchain-integrity gate · verifier core · evidence envelope (provenance / subject / always-present suppressions) · eIDAS seal declaration |
| [`@infraweaver-io/models`](packages/models) | 0.1.7 | model catalog (providers · aliases · slug/env resolution) · cost & token quotas · usage record |
| [`@infraweaver-io/crosswalk`](packages/crosswalk) | 1.2.0 | the compliance-crosswalk vocabulary — framework registry with machine-enforced licence, the 12 themes, the NIST 800-53 hub layer |
| [`@infraweaver-io/policy-spec`](packages/policy-spec) | 1.2.0 | the authored-policy rule spec — validate, evaluate against planned values, self-test |
| [`@infraweaver-io/report-contract`](packages/report-contract) | 0.1.5 | the Action ⇄ Cloud ⇄ MCP report wire — contract types, enums, limits |

`core → sandbox → ci` is the dependency chain; `attest` takes only `core` (for `errorMessage`),
`models` takes nothing, and `policy-spec` takes `crosswalk` (themes) and `report-contract`
(severities). `crosswalk`, `policy-spec` and `report-contract` are pure declarations (a
vocabulary, a spec, a wire contract) rather than code lifted out of the Action, which is why
`crosswalk` and `policy-spec` are past 1.0 while the extracted runtime packages — and
`report-contract` — are still 0.x. The one
inversion worth knowing: `core`'s `ensurePackageManager` takes a subprocess runner as a parameter
rather than importing `sandbox`, because `sandbox` already depends on `core` for its logger.

There is no `cloud` package, deliberately — see the step-8 row below.

## The order of work, as it ran

| Step | Package | Status |
|---|---|---|
| 1 | `core` | done |
| 2 | `ci` — diff primitives (`rangeDiff`, `diffCoverage`) | done |
| 3 | `sandbox` — subprocess trio | done |
| 4 | `attest` — toolchain integrity, signing/keyless, verifier core | done |
| 5 | `ci` — GitHub auth + comment lifecycle | **partial** — git auth server, `$git` and the progress-comment lifecycle moved. `github.ts` did not: it reads the Cloud OIDC audience from the transport that step 8 could not extract, so its seam depends on that decision |
| 6 | `sandbox` — **guardrails (security-critical)** | **partial** — the path/glob primitives and the policy publish moved (see below) |
| 7 | `attest` — evidence envelope split | **done** (pre-1.0, emitted bytes unchanged, schema stays v0.9) — envelope types, `buildSuppressionSummary` and the eIDAS declaration moved; `buildEvidenceBundle` stayed as product composition because the serialised field order is part of the signed bytes and every payload field is a product type |
| 8 | `models` + `cloud` | **models done; `cloud` will not happen** — see below |

### Step 6: what moved and what did not

Moved, because each is a self-contained mechanism: `pathSafety` (workspace confinement, symlink-aware),
`glob` (the allow/deny matcher), `nativeFsDenies` (the `.git` write-deny set), `writeGateSource` (the
embedded gate script), and the `writePolicy` record shape plus its atomic publish.

Stayed, because they are bound to the product, not the boundary: `buildWritePolicy` (which globs THIS
product allows), `gateServer` (bound to the host's agent-harness types), and `claudePretoolGate`
(Claude Code's hook wiring). That is the cut line decided up front — the policy *mechanism* is
generic, the policy *content* is not: "share the guardrails, not the harness".

**This boundary must not be compressed.** An LLM writes and executes code inside it, in customer CI.
Two properties are load-bearing and easy to lose in a refactor:

- `globToRegex` is embedded VERBATIM into the gate scripts via `Function.prototype.toString`. The
  push-time and write-time gates must compile identical regexes; a subtly different matcher on
  either side is a hole, not a cosmetic difference.
- `publishWritePolicy` takes its policy as a THUNK so the caller's derivation runs inside the same
  try/catch as the write. It is best-effort by design and degrades to "no policy published", which is
  only safe because the caller's push-time gates still fail closed.

### Step 8: why there is no `cloud` package

`action.yml` runs both Action entrypoints as raw TypeScript under `using: node24`, with **no
`node_modules`**. `utils/cloud/cloudFetchCore.ts` is inside that graph, and it is the transport *core* —
`apiUrl`, `apiFetch` and `cloudClient` are all thin wrappers over it. Extracting the wrappers while
the core stays behind would invert the dependency: the package would import its own core back from
the consumer. `billingErrors.ts` is separately unsuitable — it is almost entirely product copy, which
the same cut line keeps per-product.

So the transport is blocked on a product change (decoupling the post hook), not on extraction effort,
and a package that cannot hold its own core is not worth reserving a name for. The stub was removed
rather than left standing as a promise.

**Step 7 is bounded by a version, not a calendar.** The evidence schema is
`"infraweaver-evidence/v0.9"`. Generalising the envelope pre-1.0 costs a version bump; post-1.0 it
costs a migration.

## Working rules

1. **Extract on first real need by a second consumer, never speculatively.** A package with one
   consumer is a fork with extra steps. Steps 1–4 are exempt only as the pilot that proves the
   mechanics.
2. **The consumer migrates to the package in the same change** that deletes its own copy. Two live
   implementations of the same sandbox is precisely the failure this repo exists to prevent.
3. **Every extraction is behaviour-preserving.** Tests move with the code. This is a refactor.
4. **Brand constants become parameters.** No module here reads `src/brand.ts`, an
   `INFRAWEAVER_*` env var, or a product name. Each package README lists the parameters that
   replaced its constants.
5. **Published to GitHub Packages only, never to the public npm registry.** All eight packages are
   AGPL-3.0-or-later (see [Licensing](#licensing)); the registry stays private so consumers are
   chosen by access, not by licence. The one deliberately-public artefact in the wider stack — the
   MIT verifier — is a *product* package that consumes `attest`'s verifier core and ships under
   its own name.
6. **Target the TypeScript version every consumer can compile.** Don't let a shared package adopt
   `tsgo`-only behaviour before every consumer can follow.

## Local development

```bash
pnpm install
pnpm typecheck   # one pass over every package, sources and tests
pnpm lint
pnpm test        # vitest, watch
pnpm test:run    # vitest, once
pnpm build       # tsc emit per package — the publish gate
```

Cross-package imports resolve to **source** during typecheck and test, so a change in `core` is
checked against its consumers with no build step. That mapping is declared twice, in two places,
and both are deliberate:

- `paths` in the **root `tsconfig.json`** — the typecheck-only project. It must NOT live in
  `tsconfig.base.json`, which the per-package build configs extend: a source mapping there drags a
  dependency's files into the consumer's program, outside its `rootDir`, and the emit fails
  (TS6059). Builds resolve through `node_modules` to the dependency's `dist`, which
  `pnpm -r run build` has already produced because it runs in topological order.
- `resolve.alias` in **`vitest.config.ts`** — not the `@infraweaver-io/source` export condition the
  manifests declare. That condition is real and works for bundlers and for
  `node --conditions=@infraweaver-io/source`, but Vitest externalizes workspace-linked dependencies
  and hands them to Node's resolver, which never sees `resolve.conditions`.

Emit is unaffected either way: the emitted specifier stays `@infraweaver-io/core` and resolves
through `node_modules` at the consumer.

TypeScript 7 note: `baseUrl` has been **removed**, so `paths` targets are relative to the config
file that declares them.

`sandbox` and `ci` spawn **real subprocesses** in their tests, on purpose. Timeout, output-cap,
signal-delivery and secret-stripping behaviour only exists at the real process boundary; mocking it
would test the mock.

## Process-wide state

Six pieces of state are module-level variables, so they are shared by everything in one process
(and by every test in one vitest worker): the logger (`core/logger`), the user env allow-list
(`core/secrets`), the registered secrets and token prefixes (`core/redact`), the git binary
fingerprint and the auth server (`ci/gitAuth`) and the OIDC token fetcher (`attest/keylessOidc`).
That is deliberate for the intended shape, one host per process (a GitHub Action run, a CLI, a
server). Two hosts in one process would see each other's secrets and loggers. If a second consumer
needs that, add a factory next to the variable rather than reaching around it, and reset the
variable in tests.

## Licensing

Every package in this repository is licensed under **AGPL-3.0-or-later**, with the full text in
each package's own `LICENSE`: `attest`, `ci`, `core`, `crosswalk`, `models`, `policy-spec`,
`report-contract` and `sandbox`. They are the packages that the Infraweaver GitHub Action and the
Infraweaver MCP server depend on, and an AGPL package's own dependencies must be AGPL too, so the
dependency chain is covered end to end.

Anything else in this repository — workspace tooling, and any package added later without its own
`LICENSE` — is proprietary: all rights reserved, with no licence granted to third parties.

The copyright holder, Gabriel Ignat, uses the packages under his own rights, which the AGPL does
not restrict, including in proprietary software. A commercial licence for the AGPL packages is
available for organisations that cannot use them under the AGPL, for example to embed them in a
closed-source product; contact [contact@infraweaver.io](mailto:contact@infraweaver.io). The
MIT-licensed evidence verifier is a separate product package that consumes `attest`'s verifier
core and ships under its own name and licence.

## Registry

GitHub Packages (`npm.pkg.github.com`). The registry requires the npm scope to equal the GitHub org
name, which is why the scope is org-branded even though every package is internal. The coupling is
cosmetic and a later rename touches only consumers.

- **Publish** — automated. `release-please` derives versions from Conventional Commits and opens one
  grouped release PR; merging it cuts the tags and `.github/workflows/release.yml` publishes each
  released package with `GITHUB_TOKEN` and `permissions: packages: write`. No npm account is
  involved. Never hand-edit a `version`, a `CHANGELOG.md`, or `.release-please-manifest.json`.
- **Consume in CI** — the consumer repo carries an `.npmrc` with
  `@infraweaver-io:registry=https://npm.pkg.github.com` plus
  `//npm.pkg.github.com/:_authToken=${NODE_AUTH_TOKEN}`, and sets
  `NODE_AUTH_TOKEN: ${{ secrets.GITHUB_TOKEN }}` in the workflow. Each private package must grant
  read access to each consuming repo once (package settings → repository access).
- **Consume locally** — a classic PAT with `read:packages` in your **user-level** `~/.npmrc`. Never
  commit one.
- **End users are unaffected** — `infraweaver-action` ships a bundled `dist/`, so installing the
  Action never touches this registry. Only org CI needs access, which is why these packages never
  need to be public.

## Consuming these packages

**Import by per-module subpath, not the barrel:**

```ts
import { retry } from "@infraweaver-io/core/retry";
import { $ } from "@infraweaver-io/sandbox/shell";
import { spawn } from "@infraweaver-io/sandbox/subprocess";
```

There is **no `.` barrel** — the eight `src/index.ts` barrels and their `"."` export entries were
deleted (they had zero importers and had already drifted), so a bare-specifier import now fails at
resolution, which enforces the rule. The original reason stands too: `vi.mock` names one module —
a test file mocking two sandbox modules through a barrel collides on a single specifier and the
second factory silently wins, and a partial factory over a barrel blanks out every other export
for the graph under test. Subpaths keep mocking as precise as it is against local files. Each package lists its public modules one by one in `exports`, each mapped to `dist/<name>.js`
(source under the `@infraweaver-io/source` condition). A module in `src/` that is not listed is
private, and `test/exports.contract.test.ts` fails until a new one is either listed or named there
as internal. `src/` is not published, so each manifest repeats the map in `publishConfig.exports` without that
condition and pnpm swaps it in at pack time; `test/exports.contract.test.ts` keeps the two in step.

**Do not re-export a package module from a local file just to rename it.** A file whose only content
is `export { x } from "@infraweaver-io/core/x"` hides which dependency a module really has and gives
shared behaviour a second place to drift into. A local module is warranted only when it BINDS
something — a brand constant or an injected dependency.

**Install the seams once at host startup:**

```ts
import { setLogger } from "@infraweaver-io/core/logger";
import { registerTokenPrefix } from "@infraweaver-io/core/redact";
import { setOidcTokenFetcher } from "@infraweaver-io/attest/keylessOidc";
import { TOKEN_PREFIX } from "#app/brand";
import { log } from "#app/utils/log";

setLogger(log);                    // packages log through the host's logger
registerTokenPrefix(TOKEN_PREFIX); // "iwvr_" tokens masked by shape
setOidcTokenFetcher((aud) => fetchOidcIdToken(readOidcCreds()!, aud));
```

Consumers depend on the **published** packages as ordinary semver ranges resolved from
`npm.pkg.github.com` — there is no workspace link and no `link:` specifier, so a consumer needs
neither this repo checked out nor built. `infraweaver-action` takes all eight; `infraweaver-ui`
takes `core`, `sandbox`, `crosswalk`, `policy-spec` and `report-contract`; `whetstone-action` takes
`ci` and `sandbox`. A change here therefore reaches a consumer only once release-please has
published it **and** the consumer's range picks it up. (To try an unreleased change, flip the
consumer's specifier to `link:../infraweaver-packages/packages/<name>` locally — never commit it.)
