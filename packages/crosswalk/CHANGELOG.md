# Changelog

## 2.0.2 (2026-12-03)

### Bug Fixes

* publish under the `@arkwarden-io` scope, so dependencies resolve by their new names

## [2.0.1](https://github.com/infraweaver-io/infraweaver-packages/compare/crosswalk-v2.0.0...crosswalk-v2.0.1) (2026-12-01)


### Documentation

* license all eight packages under AGPL-3.0-or-later ([#79](https://github.com/infraweaver-io/infraweaver-packages/issues/79)) ([6cef5e3](https://github.com/infraweaver-io/infraweaver-packages/commit/6cef5e3545c682ed0f81b34f192ec9f17fc70366))
* use the Infraweaver Action and Infraweaver MCP server names ([#80](https://github.com/infraweaver-io/infraweaver-packages/issues/80)) ([76eba2f](https://github.com/infraweaver-io/infraweaver-packages/commit/76eba2fa0f12e1f086be0ec07aee529b76183975))

## [2.0.0](https://github.com/infraweaver-io/infraweaver-packages/compare/crosswalk-v1.2.0...crosswalk-v2.0.0) (2026-11-20)


### ⚠ BREAKING CHANGES

* crosswalk uses an explicit export map instead of `./*`, so only `./frameworks`, `./themes` and `./package.json` resolve and a deep import of any other path fails.

### Bug Fixes

* review fixes and remaining tracker items ([#68](https://github.com/infraweaver-io/infraweaver-packages/issues/68)) ([ab71138](https://github.com/infraweaver-io/infraweaver-packages/commit/ab71138a848689a343342c623d23f0f4d8a37d33))

## [1.2.0](https://github.com/infraweaver-io/infraweaver-packages/compare/crosswalk-v1.1.0...crosswalk-v1.2.0) (2026-10-03)


### Features

* enhance CI/CD pipeline and package exports ([6aff786](https://github.com/infraweaver-io/infraweaver-packages/commit/6aff786ee554eb7a2532b7cd9f39684811c62750))

## [1.1.0](https://github.com/infraweaver-io/infraweaver-packages/compare/crosswalk-v1.0.1...crosswalk-v1.1.0) (2026-09-07)


### Features

* add content-hash.json for evidence bundle canonicalisation and update README; remove deprecated attest/contentHash re-export ([fbcc003](https://github.com/infraweaver-io/infraweaver-packages/commit/fbcc00300c63ea0fdcad5c81e052b5da243b5f0b))

## [1.0.1](https://github.com/infraweaver-io/infraweaver-packages/compare/crosswalk-v1.0.0...crosswalk-v1.0.1) (2026-09-01)


### Bug Fixes

* remove barrel exports from models, policy-spec, report-contract, and sandbox packages ([e0e0dad](https://github.com/infraweaver-io/infraweaver-packages/commit/e0e0dadef17340ad49cdc298524ece7b10695291))

## 1.0.0 (2026-08-24)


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
