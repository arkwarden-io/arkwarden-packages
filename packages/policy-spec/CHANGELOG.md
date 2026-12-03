# Changelog

## 2.0.2 (2026-12-03)

### Bug Fixes

* publish under the `@arkwarden-io` scope, so dependencies resolve by their new names

## [2.0.1](https://github.com/infraweaver-io/infraweaver-packages/compare/policy-spec-v2.0.0...policy-spec-v2.0.1) (2026-12-01)


### Bug Fixes

* **sandbox:** settle a killed subprocess whose grandchild holds the pipe ([#77](https://github.com/infraweaver-io/infraweaver-packages/issues/77)) ([b4b7798](https://github.com/infraweaver-io/infraweaver-packages/commit/b4b7798db9a3bd1a9098a0b16b39a6d1f27c8646))
* set git safe.directory to the repository root and accept single-way nested repeats in matches patterns ([#74](https://github.com/infraweaver-io/infraweaver-packages/issues/74)) ([0955b16](https://github.com/infraweaver-io/infraweaver-packages/commit/0955b160d7b811354a7b27eb4ac5fc979062daf9))


### Documentation

* license all eight packages under AGPL-3.0-or-later ([#79](https://github.com/infraweaver-io/infraweaver-packages/issues/79)) ([6cef5e3](https://github.com/infraweaver-io/infraweaver-packages/commit/6cef5e3545c682ed0f81b34f192ec9f17fc70366))
* **policy-spec:** say the engine imports the pattern check instead of mirroring it ([#76](https://github.com/infraweaver-io/infraweaver-packages/issues/76)) ([24065f4](https://github.com/infraweaver-io/infraweaver-packages/commit/24065f4b928dbcfd93e43240d4ce75a0647743f0))
* use the Infraweaver Action and Infraweaver MCP server names ([#80](https://github.com/infraweaver-io/infraweaver-packages/issues/80)) ([76eba2f](https://github.com/infraweaver-io/infraweaver-packages/commit/76eba2fa0f12e1f086be0ec07aee529b76183975))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @infraweaver-io/crosswalk bumped to 2.0.1
    * @infraweaver-io/report-contract bumped to 0.2.1

## [2.0.0](https://github.com/infraweaver-io/infraweaver-packages/compare/policy-spec-v1.2.0...policy-spec-v2.0.0) (2026-11-20)


### ⚠ BREAKING CHANGES

* policy-spec `non_empty` fails on an empty list.
* policy-spec `matches` refuses patterns that are slow or that RE2 does not share.
* policy-spec `buildFixtures` has brand-neutral default fixture values.
* policy-spec uses an explicit export map instead of `./*`, so only `./spec` and `./package.json` resolve and a deep import of any other path fails.

### Bug Fixes

* keep capWire well formed, return validateSpec errors instead of throwing, and bound the pattern cache ([#53](https://github.com/infraweaver-io/infraweaver-packages/issues/53)) ([adc79c7](https://github.com/infraweaver-io/infraweaver-packages/commit/adc79c76a9095d1041c069e401d068387171f718))
* **policy-spec:** fail non_empty on an empty list and refuse regex syntax RE2 does not share ([#57](https://github.com/infraweaver-io/infraweaver-packages/issues/57)) ([51bfcd6](https://github.com/infraweaver-io/infraweaver-packages/commit/51bfcd6d2ce2ba9a79cc3ac2fb2bb1accf7aca27))
* review fixes and remaining tracker items ([#68](https://github.com/infraweaver-io/infraweaver-packages/issues/68)) ([ab71138](https://github.com/infraweaver-io/infraweaver-packages/commit/ab71138a848689a343342c623d23f0f4d8a37d33))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @infraweaver-io/crosswalk bumped to 2.0.0
    * @infraweaver-io/report-contract bumped to 0.2.0

## [1.2.0](https://github.com/infraweaver-io/infraweaver-packages/compare/policy-spec-v1.1.0...policy-spec-v1.2.0) (2026-10-03)


### Features

* enhance CI/CD pipeline and package exports ([6aff786](https://github.com/infraweaver-io/infraweaver-packages/commit/6aff786ee554eb7a2532b7cd9f39684811c62750))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @infraweaver-io/crosswalk bumped to 1.2.0
    * @infraweaver-io/report-contract bumped to 0.1.5

## [1.1.0](https://github.com/infraweaver-io/infraweaver-packages/compare/policy-spec-v1.0.2...policy-spec-v1.1.0) (2026-10-01)


### Features

* enhance attribute path validation and add related tests ([ec83872](https://github.com/infraweaver-io/infraweaver-packages/commit/ec83872f1909878f914a40f51b8a7481816d8d2f))
* enhance gitAuth functionality with verifiedGitPath and improve path resolution in sandbox ([d1074fd](https://github.com/infraweaver-io/infraweaver-packages/commit/d1074fd5e97fdf112f079f0628aecf0c615112ec))
* update model resolutions to reflect new versioning and enhance validation rules ([f25bc94](https://github.com/infraweaver-io/infraweaver-packages/commit/f25bc948d3b8f873aec5d636bb71ec22603a2398))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @infraweaver-io/report-contract bumped to 0.1.4

## [1.0.2](https://github.com/infraweaver-io/infraweaver-packages/compare/policy-spec-v1.0.1...policy-spec-v1.0.2) (2026-09-07)


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @infraweaver-io/crosswalk bumped to 1.1.0

## [1.0.1](https://github.com/infraweaver-io/infraweaver-packages/compare/policy-spec-v1.0.0...policy-spec-v1.0.1) (2026-09-01)


### Bug Fixes

* remove barrel exports from models, policy-spec, report-contract, and sandbox packages ([e0e0dad](https://github.com/infraweaver-io/infraweaver-packages/commit/e0e0dadef17340ad49cdc298524ece7b10695291))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @infraweaver-io/crosswalk bumped to 1.0.1
    * @infraweaver-io/report-contract bumped to 0.1.3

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


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @infraweaver-io/crosswalk bumped to 1.0.0
    * @infraweaver-io/report-contract bumped to 0.1.2
