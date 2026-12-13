<!-- markdownlint-disable MD013 MD033 MD060 -->

# Developing arkwarden-packages

Notes for people changing this repository. For what each package does and how to use it, see the README in each package directory and the [root README](../README.md). For releases, see [RELEASING.md](./RELEASING.md).

## The rule

A module belongs here only if it is **domain-free** — it would read identically to someone who has
never heard of Terraform, or of any other product domain. Anything that mentions a resource type, a
plan, a mode verb, or a compliance framework stays in the product. Where a module is 80% generic and
20% domain, the line to cut is named up front; never "extract it and see".

## Dependencies between packages

`core → sandbox → ci` is the dependency chain; `attest` takes only `core` (for `errorMessage`),
`models` takes nothing, and `policy-spec` takes `crosswalk` (themes) and `report-contract`
(severities). `crosswalk`, `policy-spec` and `report-contract` are pure declarations (a
vocabulary, a spec, a wire contract) rather than code lifted out of the Action.

The one inversion worth knowing: `core`'s `ensurePackageManager` takes a subprocess runner as a
parameter rather than importing `sandbox`, because `sandbox` already depends on `core` for its
logger.

## The sandbox boundary

`sandbox` holds the policy **mechanism** (path confinement, the glob matcher, native-FS denies, the
write gate and the policy publish). Which paths a given product allows, and the wiring to a
specific agent harness, stay with the product.

**This boundary must not be compressed.** An LLM writes and executes code inside it, in customer CI.
Two properties are load-bearing and easy to lose in a refactor:

- `globToRegex` is embedded VERBATIM into the gate scripts via `Function.prototype.toString`. The
  push-time and write-time gates must compile identical regexes; a subtly different matcher on
  either side is a hole, not a cosmetic difference.
- `publishWritePolicy` takes its policy as a THUNK so the caller's derivation runs inside the same
  try/catch as the write. It is best-effort by design and degrades to "no policy published", which is
  only safe because the caller's push-time gates still fail closed.

## Working rules

1. **Extract on first real need by a second consumer, never speculatively.** A package with one
   consumer is a fork with extra steps.
2. **The consumer migrates to the package in the same change** that deletes its own copy. Two live
   implementations of the same sandbox is precisely the failure this repo exists to prevent.
3. **Every extraction is behaviour-preserving.** Tests move with the code. This is a refactor.
4. **Brand constants become parameters.** No module here reads `src/brand.ts`, an
   `ARKWARDEN_*` env var, or a product name. The parameters that replaced them are named in each
   module's docblock.
5. **Published to the public npm registry** as `@arkwarden/*`, with provenance. All eight packages
   are AGPL-3.0-only (see [Licensing](#licensing)), so the licence, not registry access, is what
   governs use.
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
- `resolve.alias` in **`vitest.config.ts`** — not the `@arkwarden/source` export condition the
  manifests declare. That condition is real and works for bundlers and for
  `node --conditions=@arkwarden/source`, but Vitest externalizes workspace-linked dependencies
  and hands them to Node's resolver, which never sees `resolve.conditions`.

Emit is unaffected either way: the emitted specifier stays `@arkwarden/core` and resolves
through `node_modules` at the consumer.

TypeScript 7 note: `baseUrl` has been **removed**, so `paths` targets are relative to the config
file that declares them.

`sandbox` and `ci` spawn **real subprocesses** in their tests, on purpose. Timeout, output-cap,
signal-delivery and secret-stripping behaviour only exists at the real process boundary; mocking it
would test the mock.

## Mutation testing

`pnpm test:mutation` runs Stryker over `packages/sandbox/src` (`stryker.config.json`): it changes the
code one small edit at a time and checks that some test fails, so a surviving mutant is a line no test
would notice changing. It takes about half an hour, so CI runs it weekly and on demand
(`.github/workflows/mutation.yml`), not on every pull request. The run fails below
`thresholds.break`, which was set just under the first clean measured score (68.02%, so 67). Raise it as
survivors are killed, never lower it, and keep it in force when more of the sandbox moves here. The
HTML report is written to `reports/mutation/`.

Four things keep it honest, and each is easy to lose:

- **The runner is patched** (`patches/@stryker-mutator__vitest-runner@10.0.0.patch`, wired in
  `pnpm-workspace.yaml`). Unpatched, it joins test names with a space while Vitest 5 matches them
  joined with `" > "`: every test is skipped and every mutant "survives", with a score of 0% and
  "Ran 0.00 tests per mutant". If a score ever reads 0% again, suspect the patch first.
- **`tsconfigFile` names a file that does not exist**, on purpose: Stryker rewrites that file through
  the TypeScript compiler API, which TypeScript 7 does not have. Vitest never reads it.
- **`vitest.stryker.config.ts` is `vitest.config.ts` plus pinned reporters**, so the source alias
  carries over. Stryker runs Vitest in worker threads, where `process.chdir()` throws, and from a
  sandbox copy of the repository with no `.git`: a test passes its own `cwd` and makes its own
  repository rather than relying on the process's. Stryker also refuses to start unless every test
  passes there first.
- **The embedded gate helpers carry Stryker's helpers in the test.** `writeGateSource.test.ts` runs the
  `toString()` of instrumented functions, so it defines the three helpers those call (the same
  process-wide namespace), and a mutant in `globToRegex` is live in the embedded copy too.

Mutants run in the Vitest worker only: a test that spawns a child process to import a module runs
the unmutated code there, so it can neither kill nor wrongly keep a mutant.

## Process-wide state

Some state is held in module-level variables, so it is shared by everything in one process
(and by every test in one vitest worker): the logger (`core/logger`), the user env allow-list
(`core/secrets`), the registered secrets and token prefixes (`core/redact`), the git binary
fingerprint and the auth server (`ci/gitAuth`), the OIDC token fetcher (`attest/keylessOidc`),
the sandbox host (`sandbox/host`), the shell's network policy, its proxies and what they refused
(`sandbox/network`), the probed sandbox method and the background processes (`sandbox/runner`)
and the record of hidden credential files (`sandbox/workspaceCredentials`).
That is deliberate for the intended shape, one host per process (a GitHub Action run, a CLI, a
server). Two hosts in one process would see each other's secrets and loggers. If a second consumer
needs that, add a factory next to the variable rather than reaching around it, and reset the
variable in tests. The sandbox host is stricter: `setSandboxHost` takes one host per process, and a
second, different one throws rather than replace the first (the same object again is a no-op).
`resetSandboxHost` is the test seam and nothing else calls it.

## Licensing

Every package in this repository is licensed under **AGPL-3.0-only**, with the full text in
each package's own `LICENSE`: `attest`, `ci`, `core`, `crosswalk`, `models`, `policy-spec`,
`report-contract` and `sandbox`. They are the packages that the ArkWarden Refactor GitHub Action and the
ArkWarden MCP server depend on, and an AGPL package's own dependencies must be AGPL too, so the
dependency chain is covered end to end.

The tarballs contain compiled first-party code only (`dist/`, `README.md`, `LICENSE`); no third-party
code is bundled or vendored, so there is no third-party notices file to ship. Runtime dependencies are
declared in `dependencies` and npm installs them with their own licence texts. `pnpm check:third-party`
keeps that true: it fails if a package starts bundling dependencies or a runtime dependency carries a
licence that is neither permissive nor AGPL-compatible, and it lists the dependencies with their licences.
A package that bundles dependencies later needs its own `THIRD_PARTY_NOTICES.md` in its tarball.

Anything else in this repository — workspace tooling, and any package added later without its own
`LICENSE` — is proprietary: all rights reserved, with no licence granted to third parties.

The copyright holder, Gabriel Ignat, uses the packages under his own rights, which the AGPL does
not restrict, including in proprietary software. A commercial licence for the AGPL packages is
available for organisations that cannot use them under the AGPL, for example to embed them in a
closed-source product; contact [contact@arkwarden.io](mailto:contact@arkwarden.io).

## Registry

The public npm registry (`registry.npmjs.org`), under the `@arkwarden` scope.

- **Publish** — automated. `release-please` derives versions from Conventional Commits and opens one
  grouped release PR; merging it cuts the tags and `.github/workflows/release.yml` publishes each
  released package with provenance, through npm trusted publishing (OIDC, `id-token: write`). Never
  hand-edit a `version`, a `CHANGELOG.md`, or `.release-please-manifest.json`.
- **Consume** — `pnpm add @arkwarden/core`, or any npm client. No registry mapping, token or
  `.npmrc` entry is needed, in CI or locally. `pnpm check:packages` fails if a root `.npmrc` sends
  any scope, or the default registry, anywhere but `registry.npmjs.org`.

## Consuming these packages

**Import by per-module subpath, not the barrel:**

```ts
import { retry } from "@arkwarden/core/retry";
import { $ } from "@arkwarden/sandbox/shell";
import { spawn } from "@arkwarden/sandbox/subprocess";
```

There is **no `.` barrel** — the eight `src/index.ts` barrels and their `"."` export entries were
deleted (they had zero importers and had already drifted), so a bare-specifier import now fails at
resolution, which enforces the rule. The original reason stands too: `vi.mock` names one module —
a test file mocking two sandbox modules through a barrel collides on a single specifier and the
second factory silently wins, and a partial factory over a barrel blanks out every other export
for the graph under test. Subpaths keep mocking as precise as it is against local files. Each package lists its public modules one by one in `exports`, each mapped to `dist/<name>.js`
(source under the `@arkwarden/source` condition). A module in `src/` that is not listed is
private, and `test/exports.contract.test.ts` fails until a new one is either listed or named there
as internal. `src/` is not published, so each manifest repeats the map in `publishConfig.exports` without that
condition and pnpm swaps it in at pack time; `test/exports.contract.test.ts` keeps the two in step.

**Do not re-export a package module from a local file just to rename it.** A file whose only content
is `export { x } from "@arkwarden/core/x"` hides which dependency a module really has and gives
shared behaviour a second place to drift into. A local module is warranted only when it BINDS
something — a brand constant or an injected dependency.

**Install the seams once at host startup:**

```ts
import { setLogger } from "@arkwarden/core/logger";
import { registerTokenPrefix } from "@arkwarden/core/redact";
import { setOidcTokenFetcher } from "@arkwarden/attest/keylessOidc";
import { setSandboxHost } from "@arkwarden/sandbox/host";
import { TOKEN_PREFIX } from "#app/brand";
import { log } from "#app/utils/log";

setLogger(log);                    // packages log through the host's logger
registerTokenPrefix(TOKEN_PREFIX); // "akw_" tokens masked by shape
setOidcTokenFetcher((aud) => fetchOidcIdToken(readOidcCreds()!, aud));
setSandboxHost(sandboxHost);       // the product's part of the sandbox (temp dir, seals, wording)
```

Consumers depend on the **published** packages as ordinary semver ranges resolved from
npm — there is no workspace link and no `link:` specifier, so a consumer needs
neither this repo checked out nor built. `arkwarden-refactor` takes all eight; the Cloud app
takes `core`, `sandbox`, `crosswalk`, `policy-spec` and `report-contract`. A change here therefore reaches a consumer only once release-please has
published it **and** the consumer's range picks it up. (To try an unreleased change, flip the
consumer's specifier to `link:../arkwarden-packages/packages/<name>` locally — never commit it.)
