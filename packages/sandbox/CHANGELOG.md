# Changelog

## [0.1.8](https://github.com/infraweaver-io/infraweaver-packages/compare/sandbox-v0.1.7...sandbox-v0.1.8) (2026-10-03)


### Features

* enhance CI/CD pipeline and package exports ([6aff786](https://github.com/infraweaver-io/infraweaver-packages/commit/6aff786ee554eb7a2532b7cd9f39684811c62750))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @infraweaver-io/core bumped to 0.1.5

## [0.1.7](https://github.com/infraweaver-io/infraweaver-packages/compare/sandbox-v0.1.6...sandbox-v0.1.7) (2026-10-01)


### Features

* add windowsHide option to spawn for console window management on Windows ([ac7ba43](https://github.com/infraweaver-io/infraweaver-packages/commit/ac7ba43e933e73714b1be611155e0d5ec862a204))
* enhance gitAuth functionality with verifiedGitPath and improve path resolution in sandbox ([d1074fd](https://github.com/infraweaver-io/infraweaver-packages/commit/d1074fd5e97fdf112f079f0628aecf0c615112ec))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @infraweaver-io/core bumped to 0.1.4

## [0.1.6](https://github.com/infraweaver-io/infraweaver-packages/compare/sandbox-v0.1.5...sandbox-v0.1.6) (2026-09-07)


### Features

* add content-hash.json for evidence bundle canonicalisation and update README; remove deprecated attest/contentHash re-export ([fbcc003](https://github.com/infraweaver-io/infraweaver-packages/commit/fbcc00300c63ea0fdcad5c81e052b5da243b5f0b))
* add tests for normalizeEnv and nativeFsDenies; implement write gate source tests and enhance refusal message handling ([a25cbf8](https://github.com/infraweaver-io/infraweaver-packages/commit/a25cbf8d7561a0ef50fe2af430dd82ccb30ee0e0))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @infraweaver-io/core bumped to 0.1.3

## [0.1.5](https://github.com/infraweaver-io/infraweaver-packages/compare/sandbox-v0.1.4...sandbox-v0.1.5) (2026-09-01)


### Features

* **core:** implement contentHash module and associated tests for canonical serialization ([604f204](https://github.com/infraweaver-io/infraweaver-packages/commit/604f204c4360c2a869102e8926c6882d754c5a50))


### Bug Fixes

* remove barrel exports from models, policy-spec, report-contract, and sandbox packages ([e0e0dad](https://github.com/infraweaver-io/infraweaver-packages/commit/e0e0dadef17340ad49cdc298524ece7b10695291))
* **tests:** remove sibling repo checks and streamline contract tests for errorMessage and glob-semantics ([604f204](https://github.com/infraweaver-io/infraweaver-packages/commit/604f204c4360c2a869102e8926c6882d754c5a50))


### Refactoring

* replace inline error handling with errorMessage utility across multiple files ([ed0a7aa](https://github.com/infraweaver-io/infraweaver-packages/commit/ed0a7aa67a5ed7ab445c7a686f70f94aae0c9836))
* update README and documentation for clarity on cross-repo dependencies ([604f204](https://github.com/infraweaver-io/infraweaver-packages/commit/604f204c4360c2a869102e8926c6882d754c5a50))
* update README files to reflect module exports and extraction status; clean up subprocess signal handling ([ee63fcd](https://github.com/infraweaver-io/infraweaver-packages/commit/ee63fcdbae02217146f212456e634c49932bd9ee))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @infraweaver-io/core bumped to 0.1.2

## [0.1.4](https://github.com/infraweaver-io/infraweaver-packages/compare/sandbox-v0.1.3...sandbox-v0.1.4) (2026-08-23)


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @infraweaver-io/core bumped to 0.1.1

## [0.1.3](https://github.com/infraweaver-io/infraweaver-packages/compare/sandbox-v0.1.2...sandbox-v0.1.3) (2026-08-19)


### Bug Fixes

* update imports to use specific modules from @infraweaver-io/core and @infraweaver-io/sandbox ([95bc162](https://github.com/infraweaver-io/infraweaver-packages/commit/95bc162309a3481ef5e9c7fa080417c2a637a0e8))

## [0.1.2](https://github.com/infraweaver-io/infraweaver-packages/compare/sandbox-v0.1.1...sandbox-v0.1.2) (2026-08-19)


### Features

* add cross-project contract fixtures and tests for glob semantics ([c14f7ff](https://github.com/infraweaver-io/infraweaver-packages/commit/c14f7ffc8b321e20dbe24d8c144e9cdd687f1cd5))


### Bug Fixes

* update linting command in CI and improve readability of sibling path definition ([8e8dcfa](https://github.com/infraweaver-io/infraweaver-packages/commit/8e8dcfa2185e7659e67a10e5413e4bb98fa86484))

## [0.1.1](https://github.com/infraweaver-io/infraweaver-packages/compare/sandbox-v0.1.0...sandbox-v0.1.1) (2026-08-18)


### Features

* add agent usage tracking and cost formatting ([cfe143a](https://github.com/infraweaver-io/infraweaver-packages/commit/cfe143a0bf7cc65903df96c85e4b982a0b424629))
* enhance path safety checks ([cfe143a](https://github.com/infraweaver-io/infraweaver-packages/commit/cfe143a0bf7cc65903df96c85e4b982a0b424629))
* establish write-time policy management ([cfe143a](https://github.com/infraweaver-io/infraweaver-packages/commit/cfe143a0bf7cc65903df96c85e4b982a0b424629))
* implement glob matching functionality ([cfe143a](https://github.com/infraweaver-io/infraweaver-packages/commit/cfe143a0bf7cc65903df96c85e4b982a0b424629))
