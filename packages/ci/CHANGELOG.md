# Changelog

## [0.3.10](https://github.com/arkwarden-io/arkwarden-packages/compare/ci-v0.3.9...ci-v0.3.10) (2027-01-02)


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @arkwarden/sandbox bumped to 0.3.10

## [0.3.9](https://github.com/arkwarden-io/arkwarden-packages/compare/ci-v0.3.8...ci-v0.3.9) (2026-12-30)


### Bug Fixes

* seal the tool cache, hide ssh-agent and switch off hooks in repository configuration ([#115](https://github.com/arkwarden-io/arkwarden-packages/issues/115)) ([eb9c302](https://github.com/arkwarden-io/arkwarden-packages/commit/eb9c302ae5264668ed466242664708e5d9d8cbbeb7eb251121a9eede8311fd61))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @arkwarden/core bumped to 0.3.7
    * @arkwarden/sandbox bumped to 0.3.9

## [0.3.8](https://github.com/arkwarden-io/arkwarden-packages/compare/ci-v0.3.7...ci-v0.3.8) (2026-12-28)


### Bug Fixes

* **ci:** count only lines a read returned, run only system programs, and publish only what two builds agree on ([#103](https://github.com/arkwarden-io/arkwarden-packages/issues/103)) ([ac10d43](https://github.com/arkwarden-io/arkwarden-packages/commit/ac10d4303d7b202eefa50069af42e3ee3db78d5fc666a425093f0fc0aceea60e))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @arkwarden/core bumped to 0.3.6
    * @arkwarden/sandbox bumped to 0.3.8

## [0.3.7](https://github.com/arkwarden-io/arkwarden-packages/compare/ci-v0.3.6...ci-v0.3.7) (2026-12-17)


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @arkwarden/core bumped to 0.3.5
    * @arkwarden/sandbox bumped to 0.3.7

## [0.3.6](https://github.com/arkwarden-io/arkwarden-packages/compare/ci-v0.3.5...ci-v0.3.6) (2026-12-16)


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @arkwarden/sandbox bumped to 0.3.6

## [0.3.5](https://github.com/arkwarden-io/arkwarden-packages/compare/ci-v0.3.4...ci-v0.3.5) (2026-12-16)


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @arkwarden/sandbox bumped to 0.3.5

## [0.3.4](https://github.com/arkwarden-io/arkwarden-packages/compare/ci-v0.3.3...ci-v0.3.4) (2026-12-15)


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @arkwarden/core bumped to 0.3.4
    * @arkwarden/sandbox bumped to 0.3.4

## [0.3.3](https://github.com/arkwarden-io/arkwarden-packages/compare/ci-v0.3.2...ci-v0.3.3) (2026-12-14)


### Bug Fixes

* **ci:** refuse authenticated git when repo config sets URL-scoped network keys ([#62](https://github.com/arkwarden-io/arkwarden-packages/issues/62)) ([0f73649](https://github.com/arkwarden-io/arkwarden-packages/commit/0f73649f92a562cc3195d1d1d0dbc728a395c3149fbf75f87048e3183b602c80))
* **sandbox:** close the process-exit, resolver and allow-list edges in the shell sandbox ([#63](https://github.com/arkwarden-io/arkwarden-packages/issues/63)) ([bf0f677](https://github.com/arkwarden-io/arkwarden-packages/commit/bf0f67798829071e04b7224381ba3e69b7cb2b4035ad36ecdf6124e8ce74dc7b))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @arkwarden/core bumped to 0.3.3
    * @arkwarden/sandbox bumped to 0.3.3

## [0.3.2](https://github.com/arkwarden-io/arkwarden-packages/compare/ci-v0.3.1...ci-v0.3.2) (2026-12-14)


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @arkwarden/core bumped to 0.3.2
    * @arkwarden/sandbox bumped to 0.3.2

## [0.3.1](https://github.com/arkwarden-io/arkwarden-packages/compare/ci-v0.3.0...ci-v0.3.1) (2026-12-12)


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @arkwarden/core bumped to 0.3.1
    * @arkwarden/sandbox bumped to 0.3.1

## [0.3.0](https://github.com/arkwarden-io/arkwarden-packages/compare/ci-v0.2.4...ci-v0.3.0) (2026-12-12)


### ⚠ BREAKING CHANGES

* **sandbox,attest:** real paths and safe I/O within the cwd, a required verifier pin, and process-group, proxy and secret-registry fixes ([#42](https://github.com/arkwarden-io/arkwarden-packages/issues/42))

### Features

* **sandbox,attest:** real paths and safe I/O within the cwd, a required verifier pin, and process-group, proxy and secret-registry fixes ([#42](https://github.com/arkwarden-io/arkwarden-packages/issues/42)) ([1a53647](https://github.com/arkwarden-io/arkwarden-packages/commit/1a536478fab6939f1b23aff7b9787011124c3163d55daf9e8645ba191ef6ec19))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @arkwarden/core bumped to 0.3.0
    * @arkwarden/sandbox bumped to 0.3.0

## [0.2.4](https://github.com/arkwarden-io/arkwarden-packages/compare/ci-v0.2.3...ci-v0.2.4) (2026-12-11)


### Bug Fixes

* **release:** publish the tagged commit on recovery, run the cross-repo contract tests in CI, and align the licence to AGPL-3.0-only ([#38](https://github.com/arkwarden-io/arkwarden-packages/issues/38)) ([04e5c26](https://github.com/arkwarden-io/arkwarden-packages/commit/04e5c26880b87c8a81996087f34a29d6af3c2c6306ee9a80313400c719b99815))
* **sandbox:** kill SIGTERM-ignoring process groups, deny current credential files and runner command files, and keep credential pointers out of child env ([#39](https://github.com/arkwarden-io/arkwarden-packages/issues/39)) ([d67e5f6](https://github.com/arkwarden-io/arkwarden-packages/commit/d67e5f6a7a73ae4bf4077827d6ac361b866f815187b3fae7caef25c9e6fa2922))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @arkwarden/core bumped to 0.2.3
    * @arkwarden/sandbox bumped to 0.2.3

## [0.2.3](https://github.com/arkwarden-io/arkwarden-packages/compare/ci-v0.2.2...ci-v0.2.3) (2026-12-09)


### Bug Fixes

* **ci:** credit shell reads of the diff through globs, copies, kept gutters and squeezed whitespace ([#34](https://github.com/arkwarden-io/arkwarden-packages/issues/34)) ([29a0c68](https://github.com/arkwarden-io/arkwarden-packages/commit/29a0c689561d530b233ececc43522f195d6b9f2d347711d43479c3901f6cf665))

## [0.2.2](https://github.com/arkwarden-io/arkwarden-packages/compare/ci-v0.2.1...ci-v0.2.2) (2026-12-06)


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @arkwarden/core bumped to 0.2.2
    * @arkwarden/sandbox bumped to 0.2.2

## [0.2.1](https://github.com/arkwarden-io/arkwarden-packages/compare/ci-v0.2.0...ci-v0.2.1) (2026-12-05)


### Bug Fixes

* **sandbox:** pin host-side git config and defuse CI runner workflow commands in child output ([#15](https://github.com/arkwarden-io/arkwarden-packages/issues/15)) ([b66c181](https://github.com/arkwarden-io/arkwarden-packages/commit/b66c181f1e1f5f88265b32bb5a694adbacc4000acafb0b987590de6dfdc9455a))
* **sandbox:** switch core.gitProxy off through the environment, pin authenticated git, and defuse runner commands at every log sink ([#16](https://github.com/arkwarden-io/arkwarden-packages/issues/16)) ([ebdee22](https://github.com/arkwarden-io/arkwarden-packages/commit/ebdee222b391fb2c8884883ba98ae23c154f77a26f47597956aa66dcd5322e75))


### Documentation

* rewrite the package READMEs ([#8](https://github.com/arkwarden-io/arkwarden-packages/issues/8)) ([7c0431b](https://github.com/arkwarden-io/arkwarden-packages/commit/7c0431bc6bc9d338df08daf3764fd4d92b0c7512f6ca768053d839cf4b52e7f1))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @arkwarden/core bumped to 0.2.1
    * @arkwarden/sandbox bumped to 0.2.1

## [0.2.0](https://github.com/arkwarden-io/arkwarden-packages/compare/ci-v0.1.0...ci-v0.2.0) (2026-12-04)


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
    * @arkwarden/sandbox bumped to 0.2.0

## [0.1.0](https://github.com/arkwarden-io/arkwarden-packages/compare/ci-v0.2.2...ci-v0.1.0) (2026-12-04)


### ⚠ BREAKING CHANGES

* rename Infraweaver to Arkwarden across the shared packages and contracts ([#88](https://github.com/arkwarden-io/arkwarden-packages/issues/88))
* attest verifyBytes returns false for any non-Ed25519 key; every package uses an explicit export map instead of "./*".

### Features

* add agent usage tracking and cost formatting ([fd13491](https://github.com/arkwarden-io/arkwarden-packages/commit/fd1349190bb4296b675784b4a330a67ceb6d88a2b93cdb7a03b290d66e4531da))
* enhance CI/CD pipeline and package exports ([24913bb](https://github.com/arkwarden-io/arkwarden-packages/commit/24913bbfe7a92f2580ab077982f195d4baa84a46dafd436997c2c31d9ad3ab18))
* enhance gitAuth functionality with verifiedGitPath and improve path resolution in sandbox ([d83d052](https://github.com/arkwarden-io/arkwarden-packages/commit/d83d052fed72588d4d8cd0cfa71a2f2b7807f2fb4683a09a6b227e613afafffc))
* enhance path safety checks ([fd13491](https://github.com/arkwarden-io/arkwarden-packages/commit/fd1349190bb4296b675784b4a330a67ceb6d88a2b93cdb7a03b290d66e4531da))
* establish write-time policy management ([fd13491](https://github.com/arkwarden-io/arkwarden-packages/commit/fd1349190bb4296b675784b4a330a67ceb6d88a2b93cdb7a03b290d66e4531da))
* implement glob matching functionality ([fd13491](https://github.com/arkwarden-io/arkwarden-packages/commit/fd1349190bb4296b675784b4a330a67ceb6d88a2b93cdb7a03b290d66e4531da))
* initial commit ([1c87d83](https://github.com/arkwarden-io/arkwarden-packages/commit/1c87d83ffc741432758858edc8ed6c7e4d6076a01b943261e69c3f1cfc1399cf))
* **models:** export the cache read note and describe all eight packages ([#40](https://github.com/arkwarden-io/arkwarden-packages/issues/40)) ([7528545](https://github.com/arkwarden-io/arkwarden-packages/commit/7528545913a5ef4c1e1fbda81e3092f9677f054139b0bf0ed849fcff6f4876dd))


### Bug Fixes

* **ci:** answer askpass only for the expected https host and isolate git from user config ([#45](https://github.com/arkwarden-io/arkwarden-packages/issues/45)) ([fdc3cb2](https://github.com/arkwarden-io/arkwarden-packages/commit/fdc3cb27a7f21235cfb38451bdac28040309d9679f165bb9f90f64df7898aaca))
* **ci:** pass the repository root as safe.directory in range-diff and gitExec ([#75](https://github.com/arkwarden-io/arkwarden-packages/issues/75)) ([6262086](https://github.com/arkwarden-io/arkwarden-packages/commit/62620868b6f169243dd915d9b3d78268c1187c61bbd7213d20162d3ec3ad5640))
* mask secrets in what sandbox and ci log or throw, and send stray console output through the logger ([#63](https://github.com/arkwarden-io/arkwarden-packages/issues/63)) ([b59e010](https://github.com/arkwarden-io/arkwarden-packages/commit/b59e01097dd174d69aa7a5d930e21da088182771e26662d34a70217c538c2be7))
* publish the packages under the [@arkwarden-io](https://github.com/arkwarden-io) scope, so their dependencies resolve by the new names ([#86](https://github.com/arkwarden-io/arkwarden-packages/issues/86)) ([9becdde](https://github.com/arkwarden-io/arkwarden-packages/commit/9becdde6f209e04020105b2b8d32f27365866c4283e2b063cbe0b73542011875))
* remove barrel exports from models, policy-spec, report-contract, and sandbox packages ([e0df6df](https://github.com/arkwarden-io/arkwarden-packages/commit/e0df6dfb58528b7623a7da17c98730d69b56597f13ffcff6f78f97f2e2d56b0e))
* review fixes and remaining tracker items ([#68](https://github.com/arkwarden-io/arkwarden-packages/issues/68)) ([3e44839](https://github.com/arkwarden-io/arkwarden-packages/commit/3e448399b4a867f610acae776505758e8f16d9eaf7af0fd556b44cd1111c8f2d))
* **sandbox:** settle a killed subprocess whose grandchild holds the pipe ([#77](https://github.com/arkwarden-io/arkwarden-packages/issues/77)) ([f1140be](https://github.com/arkwarden-io/arkwarden-packages/commit/f1140bee9de418d06c3c36e5726146f82c211e15076c758d5dae0008845c37b9))
* set git safe.directory to the repository root and accept single-way nested repeats in matches patterns ([#74](https://github.com/arkwarden-io/arkwarden-packages/issues/74)) ([2338fbb](https://github.com/arkwarden-io/arkwarden-packages/commit/2338fbb9e007949ac79025b7eab2295fc256c9c88f2f607474b4ed7c147b8f78))
* stop counting a bare read as a whole-file read, and tighten the retry, progress-comment, logger and verifier edges ([#54](https://github.com/arkwarden-io/arkwarden-packages/issues/54)) ([0983f3f](https://github.com/arkwarden-io/arkwarden-packages/commit/0983f3fb6670ec6ec237ac7f3af5e9d17e49a334b5d88fd197cd9744fe873b98))
* update imports to use specific modules from @infraweaver-io/core and @infraweaver-io/sandbox ([1fcbb41](https://github.com/arkwarden-io/arkwarden-packages/commit/1fcbb4144f6726f9cd742a5178ef1913b4b53fdc8270a4d41279ccd41dd50282))


### Refactoring

* replace inline error handling with errorMessage utility across multiple files ([c9460f8](https://github.com/arkwarden-io/arkwarden-packages/commit/c9460f82577c448c680e8779417059c275500d3f66f34546900f491dd42b9c4a))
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
    * @arkwarden-io/sandbox bumped to 0.1.0

## Changelog
