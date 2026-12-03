# Changelog

## 0.2.2 (2026-12-03)

### Bug Fixes

* publish under the `@arkwarden-io` scope, so dependencies resolve by their new names

## [0.2.1](https://github.com/infraweaver-io/infraweaver-packages/compare/attest-v0.2.0...attest-v0.2.1) (2026-12-01)


### Documentation

* license all eight packages under AGPL-3.0-or-later ([#79](https://github.com/infraweaver-io/infraweaver-packages/issues/79)) ([6cef5e3](https://github.com/infraweaver-io/infraweaver-packages/commit/6cef5e3545c682ed0f81b34f192ec9f17fc70366))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @infraweaver-io/core bumped to 0.2.1

## [0.2.0](https://github.com/infraweaver-io/infraweaver-packages/compare/attest-v0.1.7...attest-v0.2.0) (2026-11-20)


### ⚠ BREAKING CHANGES

* attest `verifyBytes` returns false for any key that is not Ed25519.
* attest uses an explicit export map instead of `./*`, so only `./eidas`, `./envelope`, `./keyless`, `./keylessOidc`, `./signing`, `./toolchainIntegrity`, `./verifyEvidence` and `./package.json` resolve and a deep import of any other path fails.

### Features

* **models:** export the cache read note and describe all eight packages ([#40](https://github.com/infraweaver-io/infraweaver-packages/issues/40)) ([f26ff29](https://github.com/infraweaver-io/infraweaver-packages/commit/f26ff29fd0557c28dec1ee0c9c5d01ca0bc4f848))


### Bug Fixes

* review fixes and remaining tracker items ([#68](https://github.com/infraweaver-io/infraweaver-packages/issues/68)) ([ab71138](https://github.com/infraweaver-io/infraweaver-packages/commit/ab71138a848689a343342c623d23f0f4d8a37d33))
* stop counting a bare read as a whole-file read, and tighten the retry, progress-comment, logger and verifier edges ([#54](https://github.com/infraweaver-io/infraweaver-packages/issues/54)) ([55736c3](https://github.com/infraweaver-io/infraweaver-packages/commit/55736c329f5472b24cb8fac7b58425eb580f193e))


### Documentation

* state what the git guards and keyless signing do not cover, and fix the stale package notes ([#61](https://github.com/infraweaver-io/infraweaver-packages/issues/61)) ([6752aa6](https://github.com/infraweaver-io/infraweaver-packages/commit/6752aa66bd38008998a9a691254e73eae0ab43fc))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @infraweaver-io/core bumped to 0.2.0

## [0.1.7](https://github.com/infraweaver-io/infraweaver-packages/compare/attest-v0.1.6...attest-v0.1.7) (2026-10-03)


### Features

* enhance CI/CD pipeline and package exports ([6aff786](https://github.com/infraweaver-io/infraweaver-packages/commit/6aff786ee554eb7a2532b7cd9f39684811c62750))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @infraweaver-io/core bumped to 0.1.5

## [0.1.6](https://github.com/infraweaver-io/infraweaver-packages/compare/attest-v0.1.5...attest-v0.1.6) (2026-10-01)


### Features

* add PR title validation workflow; update references to 'whetstone-action' ([a6c290b](https://github.com/infraweaver-io/infraweaver-packages/commit/a6c290b7e2f0bcdbbe87724eeaef4998d7cbfefe))
* enhance gitAuth functionality with verifiedGitPath and improve path resolution in sandbox ([d1074fd](https://github.com/infraweaver-io/infraweaver-packages/commit/d1074fd5e97fdf112f079f0628aecf0c615112ec))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @infraweaver-io/core bumped to 0.1.4

## [0.1.5](https://github.com/infraweaver-io/infraweaver-packages/compare/attest-v0.1.4...attest-v0.1.5) (2026-09-07)


### Features

* add content-hash.json for evidence bundle canonicalisation and update README; remove deprecated attest/contentHash re-export ([fbcc003](https://github.com/infraweaver-io/infraweaver-packages/commit/fbcc00300c63ea0fdcad5c81e052b5da243b5f0b))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @infraweaver-io/core bumped to 0.1.3

## [0.1.4](https://github.com/infraweaver-io/infraweaver-packages/compare/attest-v0.1.3...attest-v0.1.4) (2026-09-01)


### Features

* **attest:** deprecate contentHash re-export and update README; adjust dependencies ([8552fea](https://github.com/infraweaver-io/infraweaver-packages/commit/8552feacb596537ee25cf1236a2d272246e88a6a))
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

## [0.1.3](https://github.com/infraweaver-io/infraweaver-packages/compare/attest-v0.1.2...attest-v0.1.3) (2026-08-23)


### Features

* **report-contract:** create report contract package with enums, controls, limits, and posture derivations ([e653d81](https://github.com/infraweaver-io/infraweaver-packages/commit/e653d8100c4c1805f3869d92aedb27b29ca7a7a9))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @infraweaver-io/core bumped to 0.1.1

## [0.1.2](https://github.com/infraweaver-io/infraweaver-packages/compare/attest-v0.1.1...attest-v0.1.2) (2026-08-19)


### Bug Fixes

* update imports to use specific modules from @infraweaver-io/core and @infraweaver-io/sandbox ([95bc162](https://github.com/infraweaver-io/infraweaver-packages/commit/95bc162309a3481ef5e9c7fa080417c2a637a0e8))

## [0.1.1](https://github.com/infraweaver-io/infraweaver-packages/compare/attest-v0.1.0...attest-v0.1.1) (2026-08-18)


### Features

* add agent usage tracking and cost formatting ([cfe143a](https://github.com/infraweaver-io/infraweaver-packages/commit/cfe143a0bf7cc65903df96c85e4b982a0b424629))
* enhance path safety checks ([cfe143a](https://github.com/infraweaver-io/infraweaver-packages/commit/cfe143a0bf7cc65903df96c85e4b982a0b424629))
* establish write-time policy management ([cfe143a](https://github.com/infraweaver-io/infraweaver-packages/commit/cfe143a0bf7cc65903df96c85e4b982a0b424629))
* implement glob matching functionality ([cfe143a](https://github.com/infraweaver-io/infraweaver-packages/commit/cfe143a0bf7cc65903df96c85e4b982a0b424629))
