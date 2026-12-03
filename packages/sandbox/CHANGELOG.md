# Changelog

## 0.2.2 (2026-12-03)

### Bug Fixes

* publish under the `@arkwarden-io` scope, so dependencies resolve by their new names

## [0.2.1](https://github.com/infraweaver-io/infraweaver-packages/compare/sandbox-v0.2.0...sandbox-v0.2.1) (2026-12-01)


### Bug Fixes

* **ci:** pass the repository root as safe.directory in range-diff and gitExec ([#75](https://github.com/infraweaver-io/infraweaver-packages/issues/75)) ([6c66b52](https://github.com/infraweaver-io/infraweaver-packages/commit/6c66b52ba2b4c8e8ea96274c0490dda4da50b6e3))
* **sandbox:** settle a killed subprocess whose grandchild holds the pipe ([#77](https://github.com/infraweaver-io/infraweaver-packages/issues/77)) ([b4b7798](https://github.com/infraweaver-io/infraweaver-packages/commit/b4b7798db9a3bd1a9098a0b16b39a6d1f27c8646))


### Documentation

* license all eight packages under AGPL-3.0-or-later ([#79](https://github.com/infraweaver-io/infraweaver-packages/issues/79)) ([6cef5e3](https://github.com/infraweaver-io/infraweaver-packages/commit/6cef5e3545c682ed0f81b34f192ec9f17fc70366))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @infraweaver-io/core bumped to 0.2.1

## [0.2.0](https://github.com/infraweaver-io/infraweaver-packages/compare/sandbox-v0.1.8...sandbox-v0.2.0) (2026-11-20)


### ⚠ BREAKING CHANGES

* sandbox `DEFAULT_ACTIVITY_TIMEOUT_MS` is 0, so the idle timer is off unless the caller asks for it.
* sandbox `$` throws when it times out.
* sandbox `harnessTmpdirWriteDenyClaude` requires `filePrefix`.
* sandbox uses an explicit export map instead of `./*`, so only `./activity`, `./exitHandler`, `./glob`, `./nativeFsDenies`, `./pathMatch`, `./pathSafety`, `./shell`, `./subprocess`, `./writeGateSource`, `./writePolicy` and `./package.json` resolve and a deep import of any other path fails.

### Features

* **models:** export the cache read note and describe all eight packages ([#40](https://github.com/infraweaver-io/infraweaver-packages/issues/40)) ([f26ff29](https://github.com/infraweaver-io/infraweaver-packages/commit/f26ff29fd0557c28dec1ee0c9c5d01ca0bc4f848))
* **sandbox:** export validateGlob so a consumer can reject globs this dialect reads literally ([#55](https://github.com/infraweaver-io/infraweaver-packages/issues/55)) ([adaaa11](https://github.com/infraweaver-io/infraweaver-packages/commit/adaaa1114b0c7d48e977a88c962b7d4cd3f1ad7e))


### Bug Fixes

* **ci:** answer askpass only for the expected https host and isolate git from user config ([#45](https://github.com/infraweaver-io/infraweaver-packages/issues/45)) ([e1db37d](https://github.com/infraweaver-io/infraweaver-packages/commit/e1db37d5c67894d35f2ee1c704f157a52f290d04))
* mask secrets in what sandbox and ci log or throw, and send stray console output through the logger ([#63](https://github.com/infraweaver-io/infraweaver-packages/issues/63)) ([6fe0bd1](https://github.com/infraweaver-io/infraweaver-packages/commit/6fe0bd1f10bbf1a75857e0cc931dbb1d170681b0))
* review fixes and remaining tracker items ([#68](https://github.com/infraweaver-io/infraweaver-packages/issues/68)) ([ab71138](https://github.com/infraweaver-io/infraweaver-packages/commit/ab71138a848689a343342c623d23f0f4d8a37d33))
* **sandbox:** close the dangling-symlink and line-break holes in the path gates ([#42](https://github.com/infraweaver-io/infraweaver-packages/issues/42)) ([ee21267](https://github.com/infraweaver-io/infraweaver-packages/commit/ee21267004d356336692b2bbb64a133c76099466))
* **sandbox:** deny git credential files at any depth, skip the adoption check without siblings ([#71](https://github.com/infraweaver-io/infraweaver-packages/issues/71)) ([373e7d6](https://github.com/infraweaver-io/infraweaver-packages/commit/373e7d63999a43f5b437f29bbb671ab86e399f85))
* **sandbox:** do not arm the idle timer unless the caller asks for it ([#65](https://github.com/infraweaver-io/infraweaver-packages/issues/65)) ([5425e24](https://github.com/infraweaver-io/infraweaver-packages/commit/5425e242476af2ff666104f2a8b6dbe1afeed4dc))
* **sandbox:** make the subprocess wrapper bound what it says it bounds ([#44](https://github.com/infraweaver-io/infraweaver-packages/issues/44)) ([d54712b](https://github.com/infraweaver-io/infraweaver-packages/commit/d54712bd8c49d8b67e75f36a704e7240393efc92))
* **sandbox:** never let a .. segment pop the root or an empty segment when matching globs ([#43](https://github.com/infraweaver-io/infraweaver-packages/issues/43)) ([d80a8f0](https://github.com/infraweaver-io/infraweaver-packages/commit/d80a8f04f011ad73fa937c6030326685400b282a))
* **sandbox:** widen the native-FS denies for runner-home credentials and submodule configs ([#67](https://github.com/infraweaver-io/infraweaver-packages/issues/67)) ([a18d91f](https://github.com/infraweaver-io/infraweaver-packages/commit/a18d91f1a99c20112bdd81973860a16e4dcc1835))


### Performance

* **sandbox:** compile each glob once per list, pin @types/node to ^24 and update the sandbox README ([#69](https://github.com/infraweaver-io/infraweaver-packages/issues/69)) ([cd30ba8](https://github.com/infraweaver-io/infraweaver-packages/commit/cd30ba8e773a730a0cd97db49bb0bf11e918228a))


### Documentation

* state what the git guards and keyless signing do not cover, and fix the stale package notes ([#61](https://github.com/infraweaver-io/infraweaver-packages/issues/61)) ([6752aa6](https://github.com/infraweaver-io/infraweaver-packages/commit/6752aa66bd38008998a9a691254e73eae0ab43fc))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @infraweaver-io/core bumped to 0.2.0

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
