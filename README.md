<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/arkwarden-io/.github/main/brand/logo-white.svg">
  <img alt="ArkWarden" src="https://raw.githubusercontent.com/arkwarden-io/.github/main/brand/logo-black.svg" width="240">
</picture>

# arkwarden-packages

The shared TypeScript packages behind ArkWarden, published to npm under the `@arkwarden` scope. They cover process supervision, secret handling, CI helpers, evidence signing, model catalogues, and the shared vocabulary for compliance reports and policy rules. The ArkWarden Refactor GitHub Action is built on them, and you can use them in your own tooling.

## Packages

Each package has its own README with install instructions, entry points, examples and an API summary.

| Package | Purpose | npm |
| --- | --- | --- |
| [`core`](packages/core) | Injectable logger, secret redaction, environment filtering, retry, time parsing and canonical content hashing. | [@arkwarden/core](https://www.npmjs.com/package/@arkwarden/core) |
| [`sandbox`](packages/sandbox) | Bounded process supervision, a safe shell helper, workspace path confinement and glob allow and deny lists. | [@arkwarden/sandbox](https://www.npmjs.com/package/@arkwarden/sandbox) |
| [`ci`](packages/ci) | Incremental pull request diffs, diff read coverage, token-safe git authentication and progress comments. | [@arkwarden/ci](https://www.npmjs.com/package/@arkwarden/ci) |
| [`attest`](packages/attest) | Ed25519 and Sigstore signing, a compromised-toolchain gate, the evidence envelope and an offline verifier. | [@arkwarden/attest](https://www.npmjs.com/package/@arkwarden/attest) |
| [`models`](packages/models) | AI model alias catalogue with per-run cost and token quotas. | [@arkwarden/models](https://www.npmjs.com/package/@arkwarden/models) |
| [`crosswalk`](packages/crosswalk) | Compliance framework registry and the reviewed theme vocabulary. | [@arkwarden/crosswalk](https://www.npmjs.com/package/@arkwarden/crosswalk) |
| [`policy-spec`](packages/policy-spec) | Declarative single-attribute policy rules over Terraform planned values, with validation, evaluation and self-test. | [@arkwarden/policy-spec](https://www.npmjs.com/package/@arkwarden/policy-spec) |
| [`report-contract`](packages/report-contract) | The report data contract: enums, field limits, control identifiers and posture derivation. | [@arkwarden/report-contract](https://www.npmjs.com/package/@arkwarden/report-contract) |

Some packages depend on others: `sandbox` and `attest` use `core`, `ci` uses `core` and `sandbox`, and `policy-spec` uses `crosswalk` and `report-contract`. `models` has no dependencies. Installing a package pulls in what it needs.

## Installing

```sh
npm install @arkwarden/core
```

Any npm-compatible client works, and no registry configuration or token is needed. The packages require Node.js 24 or later, are ESM only and include TypeScript declarations.

There is no root import. Each package exposes one subpath per module, so import exactly what you use:

```ts
import { retry } from "@arkwarden/core/retry";
import { spawn } from "@arkwarden/sandbox/subprocess";
```

While a package is below version 1.0.0, a minor release may contain breaking changes. Use a tilde range or an exact version if you need stability.

## Building and testing locally

This is a pnpm workspace. You need Node.js 24 or later and pnpm 11 or later.

```sh
pnpm install
pnpm typecheck       # type-check sources and tests in every package
pnpm lint:ci         # lint and formatting, as CI runs it
pnpm test:run        # run the tests once
pnpm build           # compile every package to dist/
pnpm check:packages  # lint the packed tarballs with publint and attw (run after build)
```

`pnpm test` starts the test runner in watch mode, `pnpm test:coverage` adds coverage, and `pnpm lint:fix` applies lint and formatting fixes. The `sandbox` and `ci` tests start real subprocesses.

## Contributing

Commits follow [Conventional Commits](https://www.conventionalcommits.org/), with the package name as the scope, for example `fix(sandbox): ...`. The commit types decide which packages are released. [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) explains how the repository is organised and what belongs in a package, and [docs/RELEASING.md](docs/RELEASING.md) describes how releases are made.

## Licence

Every package under `packages/` is licensed under the GNU Affero General Public License, version 3 only (AGPL-3.0-only). Each package directory contains its own `LICENSE` file, and the [repository LICENSE](LICENSE) explains how the terms apply across the repository.

## Trade marks

ArkWarden™ is a trade mark of ArkWarden Ltd. Terraform is a trademark of HashiCorp, Inc. GitHub is a trademark of GitHub, Inc. Other names are trademarks of their owners. ArkWarden is not affiliated with, endorsed by or sponsored by any of them; their names are used only to say what the software works with.
