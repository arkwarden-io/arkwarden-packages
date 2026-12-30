# Changelog

## [0.3.7](https://github.com/arkwarden-io/arkwarden-packages/compare/attest-v0.3.6...attest-v0.3.7) (2026-12-30)


### Bug Fixes

* redact secret-named plan values and apply required attributes to every block ([#112](https://github.com/arkwarden-io/arkwarden-packages/issues/112)) ([84bfd9f](https://github.com/arkwarden-io/arkwarden-packages/commit/84bfd9faac15b7365fcc2095e8422cfc129a5d88e6261d77ef633ba1bcb91809))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @arkwarden/core bumped to 0.3.7

## [0.3.6](https://github.com/arkwarden-io/arkwarden-packages/compare/attest-v0.3.5...attest-v0.3.6) (2026-12-28)


### Bug Fixes

* **ci:** count only lines a read returned, run only system programs, and publish only what two builds agree on ([#103](https://github.com/arkwarden-io/arkwarden-packages/issues/103)) ([ac10d43](https://github.com/arkwarden-io/arkwarden-packages/commit/ac10d4303d7b202eefa50069af42e3ee3db78d5fc666a425093f0fc0aceea60e))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @arkwarden/core bumped to 0.3.6

## [0.3.5](https://github.com/arkwarden-io/arkwarden-packages/compare/attest-v0.3.4...attest-v0.3.5) (2026-12-17)


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @arkwarden/core bumped to 0.3.5

## [0.3.4](https://github.com/arkwarden-io/arkwarden-packages/compare/attest-v0.3.3...attest-v0.3.4) (2026-12-15)


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @arkwarden/core bumped to 0.3.4

## [0.3.3](https://github.com/arkwarden-io/arkwarden-packages/compare/attest-v0.3.2...attest-v0.3.3) (2026-12-14)


### Bug Fixes

* **policy-spec:** do not pass a self-test whose pattern could not be checked ([#64](https://github.com/arkwarden-io/arkwarden-packages/issues/64)) ([6ab52b0](https://github.com/arkwarden-io/arkwarden-packages/commit/6ab52b0d67b58a64a4aeb643e8924ac56b3a39e2e83ada8bbcff2e48fbc91b22))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @arkwarden/core bumped to 0.3.3

## [0.3.2](https://github.com/arkwarden-io/arkwarden-packages/compare/attest-v0.3.1...attest-v0.3.2) (2026-12-14)


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @arkwarden/core bumped to 0.3.2

## [0.3.1](https://github.com/arkwarden-io/arkwarden-packages/compare/attest-v0.3.0...attest-v0.3.1) (2026-12-12)


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @arkwarden/core bumped to 0.3.1

## [0.3.0](https://github.com/arkwarden-io/arkwarden-packages/compare/attest-v0.2.3...attest-v0.3.0) (2026-12-12)


### ⚠ BREAKING CHANGES

* **sandbox,attest:** real paths and safe I/O within the cwd, a required verifier pin, and process-group, proxy and secret-registry fixes ([#42](https://github.com/arkwarden-io/arkwarden-packages/issues/42))

### Features

* **sandbox,attest:** real paths and safe I/O within the cwd, a required verifier pin, and process-group, proxy and secret-registry fixes ([#42](https://github.com/arkwarden-io/arkwarden-packages/issues/42)) ([1a53647](https://github.com/arkwarden-io/arkwarden-packages/commit/1a536478fab6939f1b23aff7b9787011124c3163d55daf9e8645ba191ef6ec19))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @arkwarden/core bumped to 0.3.0

## [0.2.3](https://github.com/arkwarden-io/arkwarden-packages/compare/attest-v0.2.2...attest-v0.2.3) (2026-12-11)


### Bug Fixes

* **release:** publish the tagged commit on recovery, run the cross-repo contract tests in CI, and align the licence to AGPL-3.0-only ([#38](https://github.com/arkwarden-io/arkwarden-packages/issues/38)) ([04e5c26](https://github.com/arkwarden-io/arkwarden-packages/commit/04e5c26880b87c8a81996087f34a29d6af3c2c6306ee9a80313400c719b99815))
* **sandbox:** kill SIGTERM-ignoring process groups, deny current credential files and runner command files, and keep credential pointers out of child env ([#39](https://github.com/arkwarden-io/arkwarden-packages/issues/39)) ([d67e5f6](https://github.com/arkwarden-io/arkwarden-packages/commit/d67e5f6a7a73ae4bf4077827d6ac361b866f815187b3fae7caef25c9e6fa2922))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @arkwarden/core bumped to 0.2.3

## [0.2.2](https://github.com/arkwarden-io/arkwarden-packages/compare/attest-v0.2.1...attest-v0.2.2) (2026-12-06)


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @arkwarden/core bumped to 0.2.2

## [0.2.1](https://github.com/arkwarden-io/arkwarden-packages/compare/attest-v0.2.0...attest-v0.2.1) (2026-12-05)


### Features

* **brand:** write the product name as ArkWarden in all text ([#17](https://github.com/arkwarden-io/arkwarden-packages/issues/17)) ([7119916](https://github.com/arkwarden-io/arkwarden-packages/commit/711991602bd4a16f2b5ee3f7bc936556ae182fca7041494b1ba1d099d380e62c))


### Refactoring

* remove unused attest, sandbox and report-contract exports ([#18](https://github.com/arkwarden-io/arkwarden-packages/issues/18)) ([607bb67](https://github.com/arkwarden-io/arkwarden-packages/commit/607bb6786e3bb4d4fea8670c8231ce0be96ab251f0c76cbe0ad0477b62cf32e5))


### Documentation

* rewrite the package READMEs ([#8](https://github.com/arkwarden-io/arkwarden-packages/issues/8)) ([7c0431b](https://github.com/arkwarden-io/arkwarden-packages/commit/7c0431bc6bc9d338df08daf3764fd4d92b0c7512f6ca768053d839cf4b52e7f1))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @arkwarden/core bumped to 0.2.1

## [0.2.0](https://github.com/arkwarden-io/arkwarden-packages/compare/attest-v0.1.0...attest-v0.2.0) (2026-12-04)


### ⚠ BREAKING CHANGES

* publish the packages to npm under @arkwarden ([#4](https://github.com/arkwarden-io/arkwarden-packages/issues/4))

### Features

* publish the packages to npm under [@arkwarden](https://github.com/arkwarden) ([#4](https://github.com/arkwarden-io/arkwarden-packages/issues/4)) ([e12157a](https://github.com/arkwarden-io/arkwarden-packages/commit/e12157a14f40c3abf4947eb9dee747bad66e4a2742c819fccdf9d5cfd2754410))


### Bug Fixes

* **docs:** tidy package documentation ([30525b3](https://github.com/arkwarden-io/arkwarden-packages/commit/30525b34e768bd50de64d4f5a34864b5d74abdf44a468c8c10744f13252854a9))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @arkwarden/core bumped to 0.2.0

## [0.1.0](https://github.com/arkwarden-io/arkwarden-packages/compare/attest-v0.2.2...attest-v0.1.0) (2026-12-04)


### ⚠ BREAKING CHANGES

* rename Infraweaver to Arkwarden across the shared packages and contracts ([#88](https://github.com/arkwarden-io/arkwarden-packages/issues/88))
* attest verifyBytes returns false for any non-Ed25519 key; every package uses an explicit export map instead of "./*".

### Features

* add agent usage tracking and cost formatting ([fd13491](https://github.com/arkwarden-io/arkwarden-packages/commit/fd1349190bb4296b675784b4a330a67ceb6d88a2b93cdb7a03b290d66e4531da))
* add content-hash.json for evidence bundle canonicalisation and update README; remove deprecated attest/contentHash re-export ([90655dc](https://github.com/arkwarden-io/arkwarden-packages/commit/90655dc65dc3373c459fa99b219b752cea62c30a1ffb4e5d9016830aeca23089))
* add PR title validation workflow; update references to the Action repository ([80c8d81](https://github.com/arkwarden-io/arkwarden-packages/commit/80c8d81eb784ea1cf7fd06b706e42887bfb21350bbb9230b863409850303f566))
* **attest:** deprecate contentHash re-export and update README; adjust dependencies ([7422fdd](https://github.com/arkwarden-io/arkwarden-packages/commit/7422fdde2bd13b284edc9aeeb1ce4dee0d01be6bc5f266e87c6bfa88c44003d6))
* **core:** implement contentHash module and associated tests for canonical serialization ([12876f8](https://github.com/arkwarden-io/arkwarden-packages/commit/12876f8f4dac87c498abd79411663779b2c2f8fd573b83094daafae0fd01e7b6))
* enhance CI/CD pipeline and package exports ([24913bb](https://github.com/arkwarden-io/arkwarden-packages/commit/24913bbfe7a92f2580ab077982f195d4baa84a46dafd436997c2c31d9ad3ab18))
* enhance gitAuth functionality with verifiedGitPath and improve path resolution in sandbox ([d83d052](https://github.com/arkwarden-io/arkwarden-packages/commit/d83d052fed72588d4d8cd0cfa71a2f2b7807f2fb4683a09a6b227e613afafffc))
* enhance path safety checks ([fd13491](https://github.com/arkwarden-io/arkwarden-packages/commit/fd1349190bb4296b675784b4a330a67ceb6d88a2b93cdb7a03b290d66e4531da))
* establish write-time policy management ([fd13491](https://github.com/arkwarden-io/arkwarden-packages/commit/fd1349190bb4296b675784b4a330a67ceb6d88a2b93cdb7a03b290d66e4531da))
* implement glob matching functionality ([fd13491](https://github.com/arkwarden-io/arkwarden-packages/commit/fd1349190bb4296b675784b4a330a67ceb6d88a2b93cdb7a03b290d66e4531da))
* initial commit ([1c87d83](https://github.com/arkwarden-io/arkwarden-packages/commit/1c87d83ffc741432758858edc8ed6c7e4d6076a01b943261e69c3f1cfc1399cf))
* **models:** export the cache read note and describe all eight packages ([#40](https://github.com/arkwarden-io/arkwarden-packages/issues/40)) ([7528545](https://github.com/arkwarden-io/arkwarden-packages/commit/7528545913a5ef4c1e1fbda81e3092f9677f054139b0bf0ed849fcff6f4876dd))
* **report-contract:** create report contract package with enums, controls, limits, and posture derivations ([c5f54c9](https://github.com/arkwarden-io/arkwarden-packages/commit/c5f54c929aaeee2d24339e14e7393b36a311864916e1506bb7dec06e932f56f4))


### Bug Fixes

* publish the packages under the [@arkwarden-io](https://github.com/arkwarden-io) scope, so their dependencies resolve by the new names ([#86](https://github.com/arkwarden-io/arkwarden-packages/issues/86)) ([9becdde](https://github.com/arkwarden-io/arkwarden-packages/commit/9becdde6f209e04020105b2b8d32f27365866c4283e2b063cbe0b73542011875))
* remove barrel exports from models, policy-spec, report-contract, and sandbox packages ([e0df6df](https://github.com/arkwarden-io/arkwarden-packages/commit/e0df6dfb58528b7623a7da17c98730d69b56597f13ffcff6f78f97f2e2d56b0e))
* review fixes and remaining tracker items ([#68](https://github.com/arkwarden-io/arkwarden-packages/issues/68)) ([3e44839](https://github.com/arkwarden-io/arkwarden-packages/commit/3e448399b4a867f610acae776505758e8f16d9eaf7af0fd556b44cd1111c8f2d))
* stop counting a bare read as a whole-file read, and tighten the retry, progress-comment, logger and verifier edges ([#54](https://github.com/arkwarden-io/arkwarden-packages/issues/54)) ([0983f3f](https://github.com/arkwarden-io/arkwarden-packages/commit/0983f3fb6670ec6ec237ac7f3af5e9d17e49a334b5d88fd197cd9744fe873b98))
* **tests:** remove sibling repo checks and streamline contract tests for errorMessage and glob-semantics ([12876f8](https://github.com/arkwarden-io/arkwarden-packages/commit/12876f8f4dac87c498abd79411663779b2c2f8fd573b83094daafae0fd01e7b6))
* update imports to use specific modules from @infraweaver-io/core and @infraweaver-io/sandbox ([1fcbb41](https://github.com/arkwarden-io/arkwarden-packages/commit/1fcbb4144f6726f9cd742a5178ef1913b4b53fdc8270a4d41279ccd41dd50282))


### Refactoring

* replace inline error handling with errorMessage utility across multiple files ([c9460f8](https://github.com/arkwarden-io/arkwarden-packages/commit/c9460f82577c448c680e8779417059c275500d3f66f34546900f491dd42b9c4a))
* update README and documentation for clarity on cross-repo dependencies ([12876f8](https://github.com/arkwarden-io/arkwarden-packages/commit/12876f8f4dac87c498abd79411663779b2c2f8fd573b83094daafae0fd01e7b6))
* update README files to reflect module exports and extraction status; clean up subprocess signal handling ([653696a](https://github.com/arkwarden-io/arkwarden-packages/commit/653696a001763b198ea79672868276a3620b202ee7ee0e4d6ac081f3e8834e58))


### Documentation

* license all eight packages under AGPL-3.0-or-later ([#79](https://github.com/arkwarden-io/arkwarden-packages/issues/79)) ([4a92abe](https://github.com/arkwarden-io/arkwarden-packages/commit/4a92abedc0c071e68f96cb69d7f604104be54f212659981ffc0ddbdef63c6650))
* list each package's own breaking changes in its changelog ([#78](https://github.com/arkwarden-io/arkwarden-packages/issues/78)) ([51dd8e9](https://github.com/arkwarden-io/arkwarden-packages/commit/51dd8e97986dfe77491743ba39f9e914ae663bf09704ffff3d2a6cb90954b59c))
* state what the git guards and keyless signing do not cover, and fix the stale package notes ([#61](https://github.com/arkwarden-io/arkwarden-packages/issues/61)) ([17faf85](https://github.com/arkwarden-io/arkwarden-packages/commit/17faf85d410d74be29dbe46a37d9fce5840d90c7c8ba407b3ca1d3ec3dc0779b))


### Chores

* rename Infraweaver to Arkwarden across the shared packages and contracts ([#88](https://github.com/arkwarden-io/arkwarden-packages/issues/88)) ([61c8969](https://github.com/arkwarden-io/arkwarden-packages/commit/61c89699f82d0b13bda5678685de1ded5a0c12d71028544140ba8e43ea5059b1))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @arkwarden-io/core bumped to 0.1.0

## Changelog
