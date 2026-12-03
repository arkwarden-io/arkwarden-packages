# Changelog

## 0.2.2 (2026-12-03)

### Bug Fixes

* publish under the `@arkwarden-io` scope, so dependencies resolve by their new names

## [0.2.1](https://github.com/infraweaver-io/infraweaver-packages/compare/report-contract-v0.2.0...report-contract-v0.2.1) (2026-12-01)


### Features

* **report-contract:** add inconclusive to the review gate verdicts ([#81](https://github.com/infraweaver-io/infraweaver-packages/issues/81)) ([6d7557e](https://github.com/infraweaver-io/infraweaver-packages/commit/6d7557e62d103893c1d87d8e6d55268a9e09a6ff))
* **report-contract:** declare a cloud finding's scanner uid, resource id and Import outcome ([#82](https://github.com/infraweaver-io/infraweaver-packages/issues/82)) ([b74d0bc](https://github.com/infraweaver-io/infraweaver-packages/commit/b74d0bc817fbb523ee7cc1dfd4ac2fb3c5d3d802))


### Documentation

* license all eight packages under AGPL-3.0-or-later ([#79](https://github.com/infraweaver-io/infraweaver-packages/issues/79)) ([6cef5e3](https://github.com/infraweaver-io/infraweaver-packages/commit/6cef5e3545c682ed0f81b34f192ec9f17fc70366))
* use the Infraweaver Action and Infraweaver MCP server names ([#80](https://github.com/infraweaver-io/infraweaver-packages/issues/80)) ([76eba2f](https://github.com/infraweaver-io/infraweaver-packages/commit/76eba2fa0f12e1f086be0ec07aee529b76183975))

## [0.2.0](https://github.com/infraweaver-io/infraweaver-packages/compare/report-contract-v0.1.5...report-contract-v0.2.0) (2026-11-20)


### ⚠ BREAKING CHANGES

* report-contract uses an explicit export map instead of `./*`, so only `./contract`, `./controls`, `./enums`, `./limits`, `./posture` and `./package.json` resolve and a deep import of any other path fails.

### Features

* **report-contract:** carry every cap the Cloud enforces in WIRE_LIMITS and add clipField ([#58](https://github.com/infraweaver-io/infraweaver-packages/issues/58)) ([489f81b](https://github.com/infraweaver-io/infraweaver-packages/commit/489f81be1c822617fc1ba0eccc44cad46a47231f))


### Bug Fixes

* keep capWire well formed, return validateSpec errors instead of throwing, and bound the pattern cache ([#53](https://github.com/infraweaver-io/infraweaver-packages/issues/53)) ([adc79c7](https://github.com/infraweaver-io/infraweaver-packages/commit/adc79c76a9095d1041c069e401d068387171f718))
* review fixes and remaining tracker items ([#68](https://github.com/infraweaver-io/infraweaver-packages/issues/68)) ([ab71138](https://github.com/infraweaver-io/infraweaver-packages/commit/ab71138a848689a343342c623d23f0f4d8a37d33))

## [0.1.5](https://github.com/infraweaver-io/infraweaver-packages/compare/report-contract-v0.1.4...report-contract-v0.1.5) (2026-10-03)


### Features

* enhance CI/CD pipeline and package exports ([6aff786](https://github.com/infraweaver-io/infraweaver-packages/commit/6aff786ee554eb7a2532b7cd9f39684811c62750))

## [0.1.4](https://github.com/infraweaver-io/infraweaver-packages/compare/report-contract-v0.1.3...report-contract-v0.1.4) (2026-10-01)


### Features

* add review block and findings to report contract; enhance enums and limits for pull-request reviews ([bc3cef3](https://github.com/infraweaver-io/infraweaver-packages/commit/bc3cef318876867b79cfba7a5fb246217079f5d0))
* enhance standards report with new enums and limits; add workflow linting ([0a47462](https://github.com/infraweaver-io/infraweaver-packages/commit/0a47462ab9400969da7e38f3f7b57961ef8ecc73))

## [0.1.3](https://github.com/infraweaver-io/infraweaver-packages/compare/report-contract-v0.1.2...report-contract-v0.1.3) (2026-09-01)


### Features

* **report-contract:** enhance capWire function to include truncation marker and update documentation ([a92c892](https://github.com/infraweaver-io/infraweaver-packages/commit/a92c892d659f2e6f31bb07f4f0c7bacba3d75a66))


### Bug Fixes

* remove barrel exports from models, policy-spec, report-contract, and sandbox packages ([e0e0dad](https://github.com/infraweaver-io/infraweaver-packages/commit/e0e0dadef17340ad49cdc298524ece7b10695291))


### Refactoring

* update README files to reflect module exports and extraction status; clean up subprocess signal handling ([ee63fcd](https://github.com/infraweaver-io/infraweaver-packages/commit/ee63fcdbae02217146f212456e634c49932bd9ee))

## [0.1.2](https://github.com/infraweaver-io/infraweaver-packages/compare/report-contract-v0.1.1...report-contract-v0.1.2) (2026-08-24)


### Features

* **policy-spec:** add policy rule specification module with validation and evaluation logic ([c5f1a05](https://github.com/infraweaver-io/infraweaver-packages/commit/c5f1a05e62ad7428442e251423a6db93827da4b6))
* **policy-spec:** add TypeScript configuration for building the package ([c5f1a05](https://github.com/infraweaver-io/infraweaver-packages/commit/c5f1a05e62ad7428442e251423a6db93827da4b6))


### Bug Fixes

* **report-contract:** adjust imports and exports for better module structure ([c5f1a05](https://github.com/infraweaver-io/infraweaver-packages/commit/c5f1a05e62ad7428442e251423a6db93827da4b6))
* **report-contract:** clean up imports and formatting in contract and controls modules ([c5f1a05](https://github.com/infraweaver-io/infraweaver-packages/commit/c5f1a05e62ad7428442e251423a6db93827da4b6))
* **report-contract:** improve posture module imports for clarity ([c5f1a05](https://github.com/infraweaver-io/infraweaver-packages/commit/c5f1a05e62ad7428442e251423a6db93827da4b6))
* **vitest:** update alias regex to support hyphenated package names ([c5f1a05](https://github.com/infraweaver-io/infraweaver-packages/commit/c5f1a05e62ad7428442e251423a6db93827da4b6))


### Refactoring

* **report-contract:** streamline control IDs and field mappings in contract ([c5f1a05](https://github.com/infraweaver-io/infraweaver-packages/commit/c5f1a05e62ad7428442e251423a6db93827da4b6))

## [0.1.1](https://github.com/infraweaver-io/infraweaver-packages/compare/report-contract-v0.1.0...report-contract-v0.1.1) (2026-08-23)


### Features

* **report-contract:** create report contract package with enums, controls, limits, and posture derivations ([e653d81](https://github.com/infraweaver-io/infraweaver-packages/commit/e653d8100c4c1805f3869d92aedb27b29ca7a7a9))
