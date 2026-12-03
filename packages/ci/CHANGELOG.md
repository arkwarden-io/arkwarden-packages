# Changelog

## 0.2.2 (2026-12-03)

### Bug Fixes

* publish under the `@arkwarden-io` scope, so dependencies resolve by their new names

## [0.2.1](https://github.com/infraweaver-io/infraweaver-packages/compare/ci-v0.2.0...ci-v0.2.1) (2026-12-01)


### Bug Fixes

* **ci:** pass the repository root as safe.directory in range-diff and gitExec ([#75](https://github.com/infraweaver-io/infraweaver-packages/issues/75)) ([6c66b52](https://github.com/infraweaver-io/infraweaver-packages/commit/6c66b52ba2b4c8e8ea96274c0490dda4da50b6e3))
* **sandbox:** settle a killed subprocess whose grandchild holds the pipe ([#77](https://github.com/infraweaver-io/infraweaver-packages/issues/77)) ([b4b7798](https://github.com/infraweaver-io/infraweaver-packages/commit/b4b7798db9a3bd1a9098a0b16b39a6d1f27c8646))
* set git safe.directory to the repository root and accept single-way nested repeats in matches patterns ([#74](https://github.com/infraweaver-io/infraweaver-packages/issues/74)) ([0955b16](https://github.com/infraweaver-io/infraweaver-packages/commit/0955b160d7b811354a7b27eb4ac5fc979062daf9))


### Documentation

* license all eight packages under AGPL-3.0-or-later ([#79](https://github.com/infraweaver-io/infraweaver-packages/issues/79)) ([6cef5e3](https://github.com/infraweaver-io/infraweaver-packages/commit/6cef5e3545c682ed0f81b34f192ec9f17fc70366))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @infraweaver-io/core bumped to 0.2.1
    * @infraweaver-io/sandbox bumped to 0.2.1

## [0.2.0](https://github.com/infraweaver-io/infraweaver-packages/compare/ci-v0.1.8...ci-v0.2.0) (2026-11-20)


### ⚠ BREAKING CHANGES

* ci renames `createLeapingProgressComment` to `createProgressComment`.
* ci `computeIncrementalDiff` returns a Promise, and its `exec` option must return one too.
* ci `$git` ignores user and system git config, askpass answers only the expected https host, and non-hex refs return null.
* ci uses an explicit export map instead of `./*`, so only `./diffCoverage`, `./gitAuth`, `./gitAuthServer`, `./progressComment`, `./rangeDiff` and `./package.json` resolve and a deep import of any other path fails.

### Features

* **models:** export the cache read note and describe all eight packages ([#40](https://github.com/infraweaver-io/infraweaver-packages/issues/40)) ([f26ff29](https://github.com/infraweaver-io/infraweaver-packages/commit/f26ff29fd0557c28dec1ee0c9c5d01ca0bc4f848))


### Bug Fixes

* **ci:** answer askpass only for the expected https host and isolate git from user config ([#45](https://github.com/infraweaver-io/infraweaver-packages/issues/45)) ([e1db37d](https://github.com/infraweaver-io/infraweaver-packages/commit/e1db37d5c67894d35f2ee1c704f157a52f290d04))
* mask secrets in what sandbox and ci log or throw, and send stray console output through the logger ([#63](https://github.com/infraweaver-io/infraweaver-packages/issues/63)) ([6fe0bd1](https://github.com/infraweaver-io/infraweaver-packages/commit/6fe0bd1f10bbf1a75857e0cc931dbb1d170681b0))
* review fixes and remaining tracker items ([#68](https://github.com/infraweaver-io/infraweaver-packages/issues/68)) ([ab71138](https://github.com/infraweaver-io/infraweaver-packages/commit/ab71138a848689a343342c623d23f0f4d8a37d33))
* stop counting a bare read as a whole-file read, and tighten the retry, progress-comment, logger and verifier edges ([#54](https://github.com/infraweaver-io/infraweaver-packages/issues/54)) ([55736c3](https://github.com/infraweaver-io/infraweaver-packages/commit/55736c329f5472b24cb8fac7b58425eb580f193e))


### Documentation

* state what the git guards and keyless signing do not cover, and fix the stale package notes ([#61](https://github.com/infraweaver-io/infraweaver-packages/issues/61)) ([6752aa6](https://github.com/infraweaver-io/infraweaver-packages/commit/6752aa66bd38008998a9a691254e73eae0ab43fc))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @infraweaver-io/core bumped to 0.2.0
    * @infraweaver-io/sandbox bumped to 0.2.0

## [0.1.8](https://github.com/infraweaver-io/infraweaver-packages/compare/ci-v0.1.7...ci-v0.1.8) (2026-10-03)


### Features

* enhance CI/CD pipeline and package exports ([6aff786](https://github.com/infraweaver-io/infraweaver-packages/commit/6aff786ee554eb7a2532b7cd9f39684811c62750))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @infraweaver-io/core bumped to 0.1.5
    * @infraweaver-io/sandbox bumped to 0.1.8

## [0.1.7](https://github.com/infraweaver-io/infraweaver-packages/compare/ci-v0.1.6...ci-v0.1.7) (2026-10-01)


### Features

* enhance gitAuth functionality with verifiedGitPath and improve path resolution in sandbox ([d1074fd](https://github.com/infraweaver-io/infraweaver-packages/commit/d1074fd5e97fdf112f079f0628aecf0c615112ec))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @infraweaver-io/core bumped to 0.1.4
    * @infraweaver-io/sandbox bumped to 0.1.7

## [0.1.6](https://github.com/infraweaver-io/infraweaver-packages/compare/ci-v0.1.5...ci-v0.1.6) (2026-09-07)


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @infraweaver-io/core bumped to 0.1.3
    * @infraweaver-io/sandbox bumped to 0.1.6

## [0.1.5](https://github.com/infraweaver-io/infraweaver-packages/compare/ci-v0.1.4...ci-v0.1.5) (2026-09-01)


### Bug Fixes

* remove barrel exports from models, policy-spec, report-contract, and sandbox packages ([e0e0dad](https://github.com/infraweaver-io/infraweaver-packages/commit/e0e0dadef17340ad49cdc298524ece7b10695291))


### Refactoring

* replace inline error handling with errorMessage utility across multiple files ([ed0a7aa](https://github.com/infraweaver-io/infraweaver-packages/commit/ed0a7aa67a5ed7ab445c7a686f70f94aae0c9836))
* update README files to reflect module exports and extraction status; clean up subprocess signal handling ([ee63fcd](https://github.com/infraweaver-io/infraweaver-packages/commit/ee63fcdbae02217146f212456e634c49932bd9ee))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @infraweaver-io/core bumped to 0.1.2
    * @infraweaver-io/sandbox bumped to 0.1.5

## [0.1.4](https://github.com/infraweaver-io/infraweaver-packages/compare/ci-v0.1.3...ci-v0.1.4) (2026-08-23)


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @infraweaver-io/core bumped to 0.1.1
    * @infraweaver-io/sandbox bumped to 0.1.4

## [0.1.3](https://github.com/infraweaver-io/infraweaver-packages/compare/ci-v0.1.2...ci-v0.1.3) (2026-08-19)


### Bug Fixes

* update imports to use specific modules from @infraweaver-io/core and @infraweaver-io/sandbox ([95bc162](https://github.com/infraweaver-io/infraweaver-packages/commit/95bc162309a3481ef5e9c7fa080417c2a637a0e8))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @infraweaver-io/sandbox bumped to 0.1.3

## [0.1.2](https://github.com/infraweaver-io/infraweaver-packages/compare/ci-v0.1.1...ci-v0.1.2) (2026-08-19)


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @infraweaver-io/sandbox bumped to 0.1.2

## [0.1.1](https://github.com/infraweaver-io/infraweaver-packages/compare/ci-v0.1.0...ci-v0.1.1) (2026-08-18)


### Features

* add agent usage tracking and cost formatting ([cfe143a](https://github.com/infraweaver-io/infraweaver-packages/commit/cfe143a0bf7cc65903df96c85e4b982a0b424629))
* enhance path safety checks ([cfe143a](https://github.com/infraweaver-io/infraweaver-packages/commit/cfe143a0bf7cc65903df96c85e4b982a0b424629))
* establish write-time policy management ([cfe143a](https://github.com/infraweaver-io/infraweaver-packages/commit/cfe143a0bf7cc65903df96c85e4b982a0b424629))
* implement glob matching functionality ([cfe143a](https://github.com/infraweaver-io/infraweaver-packages/commit/cfe143a0bf7cc65903df96c85e4b982a0b424629))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @infraweaver-io/sandbox bumped to 0.1.1
