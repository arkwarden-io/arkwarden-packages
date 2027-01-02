# Changelog

## [0.3.10](https://github.com/arkwarden-io/arkwarden-packages/compare/sandbox-v0.3.9...sandbox-v0.3.10) (2027-01-02)


### Bug Fixes

* **sandbox:** wait for a command's output before returning its result ([#119](https://github.com/arkwarden-io/arkwarden-packages/issues/119)) ([f1fc085](https://github.com/arkwarden-io/arkwarden-packages/commit/f1fc085a8f3b7211969660d5eb3814a88e916a9af91f3f94f65dce9773f157bc))

## [0.3.9](https://github.com/arkwarden-io/arkwarden-packages/compare/sandbox-v0.3.8...sandbox-v0.3.9) (2026-12-30)


### Bug Fixes

* seal the tool cache, hide ssh-agent and switch off hooks in repository configuration ([#115](https://github.com/arkwarden-io/arkwarden-packages/issues/115)) ([eb9c302](https://github.com/arkwarden-io/arkwarden-packages/commit/eb9c302ae5264668ed466242664708e5d9d8cbbeb7eb251121a9eede8311fd61))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @arkwarden/core bumped to 0.3.7

## [0.3.8](https://github.com/arkwarden-io/arkwarden-packages/compare/sandbox-v0.3.7...sandbox-v0.3.8) (2026-12-28)


### Bug Fixes

* **ci:** count only lines a read returned, run only system programs, and publish only what two builds agree on ([#103](https://github.com/arkwarden-io/arkwarden-packages/issues/103)) ([ac10d43](https://github.com/arkwarden-io/arkwarden-packages/commit/ac10d4303d7b202eefa50069af42e3ee3db78d5fc666a425093f0fc0aceea60e))
* **core:** pass only the runner's own RUNNER_ variables to the agent's shell ([#107](https://github.com/arkwarden-io/arkwarden-packages/issues/107)) ([856baf1](https://github.com/arkwarden-io/arkwarden-packages/commit/856baf1aaa6b218a30c42083913aee86e024e4786f2d30d755fa524e1246682b))
* hide the Gradle user properties file and more credential variables from the agent ([#106](https://github.com/arkwarden-io/arkwarden-packages/issues/106)) ([d535b93](https://github.com/arkwarden-io/arkwarden-packages/commit/d535b93e2a3396344cb84867b02b6af995fc6dd1a2a6263c5452493c53f5847d))
* **sandbox:** protect language tool homes and package manager credentials under the runner home ([#105](https://github.com/arkwarden-io/arkwarden-packages/issues/105)) ([7524164](https://github.com/arkwarden-io/arkwarden-packages/commit/75241640ce38671b629c68492ebd6b0e74bd4a18328fccaa5d1971d7b6e6977f))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @arkwarden/core bumped to 0.3.6

## [0.3.7](https://github.com/arkwarden-io/arkwarden-packages/compare/sandbox-v0.3.6...sandbox-v0.3.7) (2026-12-17)


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @arkwarden/core bumped to 0.3.5

## [0.3.6](https://github.com/arkwarden-io/arkwarden-packages/compare/sandbox-v0.3.5...sandbox-v0.3.6) (2026-12-16)


### Features

* **sandbox:** add requireSandbox, keep the environment out of the launcher's argv and hide runner files by default ([#74](https://github.com/arkwarden-io/arkwarden-packages/issues/74)) ([e4b9c87](https://github.com/arkwarden-io/arkwarden-packages/commit/e4b9c872f0d3811ca236f5ab9b2a7a9ad791ea385d87bf3f1594de05291309ed))

## [0.3.5](https://github.com/arkwarden-io/arkwarden-packages/compare/sandbox-v0.3.4...sandbox-v0.3.5) (2026-12-16)


### Bug Fixes

* **sandbox:** close FIFO, hardlink, credential-cover and process-tracking gaps in the sandbox ([#72](https://github.com/arkwarden-io/arkwarden-packages/issues/72)) ([ee0b1e7](https://github.com/arkwarden-io/arkwarden-packages/commit/ee0b1e76be166cfc16d614e01789d948439beae4d852b5ee2fa5f2d3eb5eac01))
* **sandbox:** refuse a final-component symlink in writeFileWithinCwd and openWithinCwd ([#71](https://github.com/arkwarden-io/arkwarden-packages/issues/71)) ([1fe1f43](https://github.com/arkwarden-io/arkwarden-packages/commit/1fe1f435f8ce4fbefa8620e99a0c794a09f2b43100ad055341e17d9fb7604c4b))

## [0.3.4](https://github.com/arkwarden-io/arkwarden-packages/compare/sandbox-v0.3.3...sandbox-v0.3.4) (2026-12-15)


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @arkwarden/core bumped to 0.3.4

## [0.3.3](https://github.com/arkwarden-io/arkwarden-packages/compare/sandbox-v0.3.2...sandbox-v0.3.3) (2026-12-14)


### Bug Fixes

* **policy-spec:** do not pass a self-test whose pattern could not be checked ([#64](https://github.com/arkwarden-io/arkwarden-packages/issues/64)) ([6ab52b0](https://github.com/arkwarden-io/arkwarden-packages/commit/6ab52b0d67b58a64a4aeb643e8924ac56b3a39e2e83ada8bbcff2e48fbc91b22))
* **sandbox:** close the process-exit, resolver and allow-list edges in the shell sandbox ([#63](https://github.com/arkwarden-io/arkwarden-packages/issues/63)) ([bf0f677](https://github.com/arkwarden-io/arkwarden-packages/commit/bf0f67798829071e04b7224381ba3e69b7cb2b4035ad36ecdf6124e8ce74dc7b))
* **sandbox:** never unlink by path in writeFileWithinCwd after a swapped directory ([#60](https://github.com/arkwarden-io/arkwarden-packages/issues/60)) ([83b22fb](https://github.com/arkwarden-io/arkwarden-packages/commit/83b22fb310af409469ee7128d058a3213364dc6edcf06d6453f76117c116eb3e))
* **sandbox:** refuse a FIFO in openWithinCwd without blocking ([#59](https://github.com/arkwarden-io/arkwarden-packages/issues/59)) ([21d5988](https://github.com/arkwarden-io/arkwarden-packages/commit/21d5988012ef86e221335afedd4549bccd6fa9bfbd20c575aa174cde6d11bc65))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @arkwarden/core bumped to 0.3.3

## [0.3.2](https://github.com/arkwarden-io/arkwarden-packages/compare/sandbox-v0.3.1...sandbox-v0.3.2) (2026-12-14)


### Features

* **sandbox:** the namespace runner, seal and egress proxy ([#54](https://github.com/arkwarden-io/arkwarden-packages/issues/54)) ([c1c0935](https://github.com/arkwarden-io/arkwarden-packages/commit/c1c09356cdc8434b21ee5a133baff332e4f920bfbb8ccc39b4dd8692ad3a81d6))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @arkwarden/core bumped to 0.3.2

## [0.3.1](https://github.com/arkwarden-io/arkwarden-packages/compare/sandbox-v0.3.0...sandbox-v0.3.1) (2026-12-12)


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @arkwarden/core bumped to 0.3.1

## [0.3.0](https://github.com/arkwarden-io/arkwarden-packages/compare/sandbox-v0.2.3...sandbox-v0.3.0) (2026-12-12)


### ⚠ BREAKING CHANGES

* **sandbox,attest:** real paths and safe I/O within the cwd, a required verifier pin, and process-group, proxy and secret-registry fixes ([#42](https://github.com/arkwarden-io/arkwarden-packages/issues/42))

### Features

* **sandbox,attest:** real paths and safe I/O within the cwd, a required verifier pin, and process-group, proxy and secret-registry fixes ([#42](https://github.com/arkwarden-io/arkwarden-packages/issues/42)) ([1a53647](https://github.com/arkwarden-io/arkwarden-packages/commit/1a536478fab6939f1b23aff7b9787011124c3163d55daf9e8645ba191ef6ec19))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @arkwarden/core bumped to 0.3.0

## [0.2.3](https://github.com/arkwarden-io/arkwarden-packages/compare/sandbox-v0.2.2...sandbox-v0.2.3) (2026-12-11)


### Bug Fixes

* **release:** publish the tagged commit on recovery, run the cross-repo contract tests in CI, and align the licence to AGPL-3.0-only ([#38](https://github.com/arkwarden-io/arkwarden-packages/issues/38)) ([04e5c26](https://github.com/arkwarden-io/arkwarden-packages/commit/04e5c26880b87c8a81996087f34a29d6af3c2c6306ee9a80313400c719b99815))
* **sandbox:** kill SIGTERM-ignoring process groups, deny current credential files and runner command files, and keep credential pointers out of child env ([#39](https://github.com/arkwarden-io/arkwarden-packages/issues/39)) ([d67e5f6](https://github.com/arkwarden-io/arkwarden-packages/commit/d67e5f6a7a73ae4bf4077827d6ac361b866f815187b3fae7caef25c9e6fa2922))
* **sandbox:** publish the write policy in place and refuse a policy path that is not a plain file ([#41](https://github.com/arkwarden-io/arkwarden-packages/issues/41)) ([c30894c](https://github.com/arkwarden-io/arkwarden-packages/commit/c30894cb200ffa97f8e88ba967f1048d31040b171f5df0d1a58297ce92d7a011))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @arkwarden/core bumped to 0.2.3

## [0.2.2](https://github.com/arkwarden-io/arkwarden-packages/compare/sandbox-v0.2.1...sandbox-v0.2.2) (2026-12-06)


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @arkwarden/core bumped to 0.2.2

## [0.2.1](https://github.com/arkwarden-io/arkwarden-packages/compare/sandbox-v0.2.0...sandbox-v0.2.1) (2026-12-05)


### Features

* **brand:** write the product name as ArkWarden in all text ([#17](https://github.com/arkwarden-io/arkwarden-packages/issues/17)) ([7119916](https://github.com/arkwarden-io/arkwarden-packages/commit/711991602bd4a16f2b5ee3f7bc936556ae182fca7041494b1ba1d099d380e62c))


### Bug Fixes

* **sandbox:** pin host-side git config and defuse CI runner workflow commands in child output ([#15](https://github.com/arkwarden-io/arkwarden-packages/issues/15)) ([b66c181](https://github.com/arkwarden-io/arkwarden-packages/commit/b66c181f1e1f5f88265b32bb5a694adbacc4000acafb0b987590de6dfdc9455a))
* **sandbox:** switch core.gitProxy off through the environment, pin authenticated git, and defuse runner commands at every log sink ([#16](https://github.com/arkwarden-io/arkwarden-packages/issues/16)) ([ebdee22](https://github.com/arkwarden-io/arkwarden-packages/commit/ebdee222b391fb2c8884883ba98ae23c154f77a26f47597956aa66dcd5322e75))


### Refactoring

* remove unused attest, sandbox and report-contract exports ([#18](https://github.com/arkwarden-io/arkwarden-packages/issues/18)) ([607bb67](https://github.com/arkwarden-io/arkwarden-packages/commit/607bb6786e3bb4d4fea8670c8231ce0be96ab251f0c76cbe0ad0477b62cf32e5))


### Documentation

* rewrite the package READMEs ([#8](https://github.com/arkwarden-io/arkwarden-packages/issues/8)) ([7c0431b](https://github.com/arkwarden-io/arkwarden-packages/commit/7c0431bc6bc9d338df08daf3764fd4d92b0c7512f6ca768053d839cf4b52e7f1))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @arkwarden/core bumped to 0.2.1

## [0.2.0](https://github.com/arkwarden-io/arkwarden-packages/compare/sandbox-v0.1.0...sandbox-v0.2.0) (2026-12-04)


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

## [0.1.0](https://github.com/arkwarden-io/arkwarden-packages/compare/sandbox-v0.2.2...sandbox-v0.1.0) (2026-12-04)


### ⚠ BREAKING CHANGES

* rename Infraweaver to Arkwarden across the shared packages and contracts ([#88](https://github.com/arkwarden-io/arkwarden-packages/issues/88))
* attest verifyBytes returns false for any non-Ed25519 key; every package uses an explicit export map instead of "./*".

### Features

* add agent usage tracking and cost formatting ([fd13491](https://github.com/arkwarden-io/arkwarden-packages/commit/fd1349190bb4296b675784b4a330a67ceb6d88a2b93cdb7a03b290d66e4531da))
* add content-hash.json for evidence bundle canonicalisation and update README; remove deprecated attest/contentHash re-export ([90655dc](https://github.com/arkwarden-io/arkwarden-packages/commit/90655dc65dc3373c459fa99b219b752cea62c30a1ffb4e5d9016830aeca23089))
* add cross-project contract fixtures and tests for glob semantics ([48091bc](https://github.com/arkwarden-io/arkwarden-packages/commit/48091bcc248720ed491ec026ca8902e0a38dabadba18afdafd492f8330d3c0ef))
* add tests for normalizeEnv and nativeFsDenies; implement write gate source tests and enhance refusal message handling ([11f6376](https://github.com/arkwarden-io/arkwarden-packages/commit/11f6376d5474e81ccb91bcaef2a1402c3965c7b0348d241becbab971a9fa62e3))
* add windowsHide option to spawn for console window management on Windows ([81241c8](https://github.com/arkwarden-io/arkwarden-packages/commit/81241c838a88e38c3a9dd8a45c09c266971ef2ea3c02f1e8bd752c6287caeb15))
* **core:** implement contentHash module and associated tests for canonical serialization ([12876f8](https://github.com/arkwarden-io/arkwarden-packages/commit/12876f8f4dac87c498abd79411663779b2c2f8fd573b83094daafae0fd01e7b6))
* enhance CI/CD pipeline and package exports ([24913bb](https://github.com/arkwarden-io/arkwarden-packages/commit/24913bbfe7a92f2580ab077982f195d4baa84a46dafd436997c2c31d9ad3ab18))
* enhance gitAuth functionality with verifiedGitPath and improve path resolution in sandbox ([d83d052](https://github.com/arkwarden-io/arkwarden-packages/commit/d83d052fed72588d4d8cd0cfa71a2f2b7807f2fb4683a09a6b227e613afafffc))
* enhance path safety checks ([fd13491](https://github.com/arkwarden-io/arkwarden-packages/commit/fd1349190bb4296b675784b4a330a67ceb6d88a2b93cdb7a03b290d66e4531da))
* establish write-time policy management ([fd13491](https://github.com/arkwarden-io/arkwarden-packages/commit/fd1349190bb4296b675784b4a330a67ceb6d88a2b93cdb7a03b290d66e4531da))
* implement glob matching functionality ([fd13491](https://github.com/arkwarden-io/arkwarden-packages/commit/fd1349190bb4296b675784b4a330a67ceb6d88a2b93cdb7a03b290d66e4531da))
* initial commit ([1c87d83](https://github.com/arkwarden-io/arkwarden-packages/commit/1c87d83ffc741432758858edc8ed6c7e4d6076a01b943261e69c3f1cfc1399cf))
* **models:** export the cache read note and describe all eight packages ([#40](https://github.com/arkwarden-io/arkwarden-packages/issues/40)) ([7528545](https://github.com/arkwarden-io/arkwarden-packages/commit/7528545913a5ef4c1e1fbda81e3092f9677f054139b0bf0ed849fcff6f4876dd))
* **sandbox:** export validateGlob so a consumer can reject globs this dialect reads literally ([#55](https://github.com/arkwarden-io/arkwarden-packages/issues/55)) ([8450b83](https://github.com/arkwarden-io/arkwarden-packages/commit/8450b83653c092cf9b50af20b56af94eb8f21ae785b9926babbc9f8d37ae2d0e))


### Bug Fixes

* **ci:** answer askpass only for the expected https host and isolate git from user config ([#45](https://github.com/arkwarden-io/arkwarden-packages/issues/45)) ([fdc3cb2](https://github.com/arkwarden-io/arkwarden-packages/commit/fdc3cb27a7f21235cfb38451bdac28040309d9679f165bb9f90f64df7898aaca))
* **ci:** pass the repository root as safe.directory in range-diff and gitExec ([#75](https://github.com/arkwarden-io/arkwarden-packages/issues/75)) ([6262086](https://github.com/arkwarden-io/arkwarden-packages/commit/62620868b6f169243dd915d9b3d78268c1187c61bbd7213d20162d3ec3ad5640))
* mask secrets in what sandbox and ci log or throw, and send stray console output through the logger ([#63](https://github.com/arkwarden-io/arkwarden-packages/issues/63)) ([b59e010](https://github.com/arkwarden-io/arkwarden-packages/commit/b59e01097dd174d69aa7a5d930e21da088182771e26662d34a70217c538c2be7))
* publish the packages under the [@arkwarden-io](https://github.com/arkwarden-io) scope, so their dependencies resolve by the new names ([#86](https://github.com/arkwarden-io/arkwarden-packages/issues/86)) ([9becdde](https://github.com/arkwarden-io/arkwarden-packages/commit/9becdde6f209e04020105b2b8d32f27365866c4283e2b063cbe0b73542011875))
* remove barrel exports from models, policy-spec, report-contract, and sandbox packages ([e0df6df](https://github.com/arkwarden-io/arkwarden-packages/commit/e0df6dfb58528b7623a7da17c98730d69b56597f13ffcff6f78f97f2e2d56b0e))
* review fixes and remaining tracker items ([#68](https://github.com/arkwarden-io/arkwarden-packages/issues/68)) ([3e44839](https://github.com/arkwarden-io/arkwarden-packages/commit/3e448399b4a867f610acae776505758e8f16d9eaf7af0fd556b44cd1111c8f2d))
* **sandbox:** close the dangling-symlink and line-break holes in the path gates ([#42](https://github.com/arkwarden-io/arkwarden-packages/issues/42)) ([0459f9b](https://github.com/arkwarden-io/arkwarden-packages/commit/0459f9bdd2fc982f8d273a97a8ca1a8068fad01192697635b8784116f8ad65ed))
* **sandbox:** deny git credential files at any depth, skip the adoption check without siblings ([#71](https://github.com/arkwarden-io/arkwarden-packages/issues/71)) ([49b41eb](https://github.com/arkwarden-io/arkwarden-packages/commit/49b41ebab63a1d3d2f84055c960f3c23683391203ad992880f13cb87b8009817))
* **sandbox:** do not arm the idle timer unless the caller asks for it ([#65](https://github.com/arkwarden-io/arkwarden-packages/issues/65)) ([ba41a0f](https://github.com/arkwarden-io/arkwarden-packages/commit/ba41a0ff5e893a994ee73774e0894883cd24e05924b675b78f0799d71bf8d930))
* **sandbox:** make the subprocess wrapper bound what it says it bounds ([#44](https://github.com/arkwarden-io/arkwarden-packages/issues/44)) ([170a0fe](https://github.com/arkwarden-io/arkwarden-packages/commit/170a0fec35b82d595692181c840174f222f485fb403156c946646d309e735eed))
* **sandbox:** never let a .. segment pop the root or an empty segment when matching globs ([#43](https://github.com/arkwarden-io/arkwarden-packages/issues/43)) ([8d66bab](https://github.com/arkwarden-io/arkwarden-packages/commit/8d66bab05803154ece9f90a80cd4f6f960069a8df7df5b1c5411b4e3d60a98e6))
* **sandbox:** settle a killed subprocess whose grandchild holds the pipe ([#77](https://github.com/arkwarden-io/arkwarden-packages/issues/77)) ([f1140be](https://github.com/arkwarden-io/arkwarden-packages/commit/f1140bee9de418d06c3c36e5726146f82c211e15076c758d5dae0008845c37b9))
* **sandbox:** widen the native-FS denies for runner-home credentials and submodule configs ([#67](https://github.com/arkwarden-io/arkwarden-packages/issues/67)) ([12222b8](https://github.com/arkwarden-io/arkwarden-packages/commit/12222b88e0902c45744fb7d46c4a5a23f91dcaa64d7d8fd2d4e75bd398bff2e9))
* **tests:** remove sibling repo checks and streamline contract tests for errorMessage and glob-semantics ([12876f8](https://github.com/arkwarden-io/arkwarden-packages/commit/12876f8f4dac87c498abd79411663779b2c2f8fd573b83094daafae0fd01e7b6))
* update imports to use specific modules from @infraweaver-io/core and @infraweaver-io/sandbox ([1fcbb41](https://github.com/arkwarden-io/arkwarden-packages/commit/1fcbb4144f6726f9cd742a5178ef1913b4b53fdc8270a4d41279ccd41dd50282))
* update linting command in CI and improve readability of sibling path definition ([946459c](https://github.com/arkwarden-io/arkwarden-packages/commit/946459c7cbe29ac47ae61aa213ef33d944c8cf0ada37a44e15cb73f281a72965))


### Performance

* **sandbox:** compile each glob once per list, pin @types/node to ^24 and update the sandbox README ([#69](https://github.com/arkwarden-io/arkwarden-packages/issues/69)) ([95625af](https://github.com/arkwarden-io/arkwarden-packages/commit/95625af70c118ef31bf5f11b69fd24e499597e3267ae75a160cc20bfd3006055))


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
