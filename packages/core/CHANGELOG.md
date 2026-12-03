# Changelog

## 0.2.2 (2026-12-03)

### Bug Fixes

* publish under the `@arkwarden-io` scope, so dependencies resolve by their new names

## [0.2.1](https://github.com/infraweaver-io/infraweaver-packages/compare/core-v0.2.0...core-v0.2.1) (2026-12-01)


### Bug Fixes

* pass the shared git object store through filterEnv and move Haiku and Gemini Pro to the current models ([#73](https://github.com/infraweaver-io/infraweaver-packages/issues/73)) ([1da4686](https://github.com/infraweaver-io/infraweaver-packages/commit/1da4686c7ed35803cd4155d8dfbe640000ccb052))
* **sandbox:** settle a killed subprocess whose grandchild holds the pipe ([#77](https://github.com/infraweaver-io/infraweaver-packages/issues/77)) ([b4b7798](https://github.com/infraweaver-io/infraweaver-packages/commit/b4b7798db9a3bd1a9098a0b16b39a6d1f27c8646))


### Documentation

* license all eight packages under AGPL-3.0-or-later ([#79](https://github.com/infraweaver-io/infraweaver-packages/issues/79)) ([6cef5e3](https://github.com/infraweaver-io/infraweaver-packages/commit/6cef5e3545c682ed0f81b34f192ec9f17fc70366))

## [0.2.0](https://github.com/infraweaver-io/infraweaver-packages/compare/core-v0.1.5...core-v0.2.0) (2026-11-20)


### ⚠ BREAKING CHANGES

* core `canonicalize` hashes differently, so hashes stored from the old output change.
* core withholds the runner command files from child environments.
* core uses an explicit export map instead of `./*`, so only `./contentHash`, `./env`, `./errorCases`, `./errors`, `./logger`, `./normalizeEnv`, `./packageManager`, `./redact`, `./retry`, `./secrets`, `./time`, `./timer`, `./version` and `./package.json` resolve and a deep import of any other path fails.

### Features

* **models:** export the cache read note and describe all eight packages ([#40](https://github.com/infraweaver-io/infraweaver-packages/issues/40)) ([f26ff29](https://github.com/infraweaver-io/infraweaver-packages/commit/f26ff29fd0557c28dec1ee0c9c5d01ca0bc4f848))


### Bug Fixes

* **core:** bound the redaction regexes so hostile log text cannot make them quadratic ([#49](https://github.com/infraweaver-io/infraweaver-packages/issues/49)) ([d3b7a26](https://github.com/infraweaver-io/infraweaver-packages/commit/d3b7a26ed07729662af404bc8de93c4bc27806bb))
* **core:** canonicalize values the way JSON.stringify does and bound their depth ([#59](https://github.com/infraweaver-io/infraweaver-packages/issues/59)) ([fc7c3df](https://github.com/infraweaver-io/infraweaver-packages/commit/fc7c3df4b7910646225a76a8ae0f6f39692b31c3))
* **core:** catch more URLs with a password and deny the runner command files in inherit mode ([#50](https://github.com/infraweaver-io/infraweaver-packages/issues/50)) ([0e7d0d0](https://github.com/infraweaver-io/infraweaver-packages/commit/0e7d0d019473dedea0b858e69594103bc83caa95))
* **core:** mask private keys, JWTs and long key names of any length in redactSecrets ([#51](https://github.com/infraweaver-io/infraweaver-packages/issues/51)) ([c3a25b1](https://github.com/infraweaver-io/infraweaver-packages/commit/c3a25b131df75e592bd758ce5e639681cdee075e))
* **core:** pass the pinned packageManager integrity hash through to corepack ([#64](https://github.com/infraweaver-io/infraweaver-packages/issues/64)) ([58bb284](https://github.com/infraweaver-io/infraweaver-packages/commit/58bb2840794b2e71d6313c489678e1698756c1a4))
* **core:** redact more secret shapes and replace overlapping secrets longest first ([#47](https://github.com/infraweaver-io/infraweaver-packages/issues/47)) ([7ba653c](https://github.com/infraweaver-io/infraweaver-packages/commit/7ba653ca755bd35783e99cb8e68cdce04ace654a))
* **core:** treat more names and URL-with-password values as secret, and stop passing the runner command files ([#48](https://github.com/infraweaver-io/infraweaver-packages/issues/48)) ([1fed559](https://github.com/infraweaver-io/infraweaver-packages/commit/1fed559514d35d32e9e7d795c828a4732e1e93cb))
* mask secrets in what sandbox and ci log or throw, and send stray console output through the logger ([#63](https://github.com/infraweaver-io/infraweaver-packages/issues/63)) ([6fe0bd1](https://github.com/infraweaver-io/infraweaver-packages/commit/6fe0bd1f10bbf1a75857e0cc931dbb1d170681b0))
* review fixes and remaining tracker items ([#68](https://github.com/infraweaver-io/infraweaver-packages/issues/68)) ([ab71138](https://github.com/infraweaver-io/infraweaver-packages/commit/ab71138a848689a343342c623d23f0f4d8a37d33))
* **sandbox:** deny git credential files at any depth, skip the adoption check without siblings ([#71](https://github.com/infraweaver-io/infraweaver-packages/issues/71)) ([373e7d6](https://github.com/infraweaver-io/infraweaver-packages/commit/373e7d63999a43f5b437f29bbb671ab86e399f85))
* stop counting a bare read as a whole-file read, and tighten the retry, progress-comment, logger and verifier edges ([#54](https://github.com/infraweaver-io/infraweaver-packages/issues/54)) ([55736c3](https://github.com/infraweaver-io/infraweaver-packages/commit/55736c329f5472b24cb8fac7b58425eb580f193e))

## [0.1.5](https://github.com/infraweaver-io/infraweaver-packages/compare/core-v0.1.4...core-v0.1.5) (2026-10-03)


### Features

* enhance CI/CD pipeline and package exports ([6aff786](https://github.com/infraweaver-io/infraweaver-packages/commit/6aff786ee554eb7a2532b7cd9f39684811c62750))

## [0.1.4](https://github.com/infraweaver-io/infraweaver-packages/compare/core-v0.1.3...core-v0.1.4) (2026-10-01)


### Features

* add PR title validation workflow; update references to 'whetstone-action' ([a6c290b](https://github.com/infraweaver-io/infraweaver-packages/commit/a6c290b7e2f0bcdbbe87724eeaef4998d7cbfefe))

## [0.1.3](https://github.com/infraweaver-io/infraweaver-packages/compare/core-v0.1.2...core-v0.1.3) (2026-09-07)


### Features

* add content-hash.json for evidence bundle canonicalisation and update README; remove deprecated attest/contentHash re-export ([fbcc003](https://github.com/infraweaver-io/infraweaver-packages/commit/fbcc00300c63ea0fdcad5c81e052b5da243b5f0b))
* add tests for normalizeEnv and nativeFsDenies; implement write gate source tests and enhance refusal message handling ([a25cbf8](https://github.com/infraweaver-io/infraweaver-packages/commit/a25cbf8d7561a0ef50fe2af430dd82ccb30ee0e0))

## [0.1.2](https://github.com/infraweaver-io/infraweaver-packages/compare/core-v0.1.1...core-v0.1.2) (2026-09-01)


### Features

* **attest:** deprecate contentHash re-export and update README; adjust dependencies ([8552fea](https://github.com/infraweaver-io/infraweaver-packages/commit/8552feacb596537ee25cf1236a2d272246e88a6a))
* **core:** implement contentHash module and associated tests for canonical serialization ([604f204](https://github.com/infraweaver-io/infraweaver-packages/commit/604f204c4360c2a869102e8926c6882d754c5a50))


### Bug Fixes

* remove barrel exports from models, policy-spec, report-contract, and sandbox packages ([e0e0dad](https://github.com/infraweaver-io/infraweaver-packages/commit/e0e0dadef17340ad49cdc298524ece7b10695291))
* remove deprecated contentHash entry from NOT_YET_ADOPTED list in adoption contract test ([702f903](https://github.com/infraweaver-io/infraweaver-packages/commit/702f903eaf54666b54c56ca3ac90a985d971b9e7))
* **tests:** remove sibling repo checks and streamline contract tests for errorMessage and glob-semantics ([604f204](https://github.com/infraweaver-io/infraweaver-packages/commit/604f204c4360c2a869102e8926c6882d754c5a50))


### Refactoring

* replace inline error handling with errorMessage utility across multiple files ([ed0a7aa](https://github.com/infraweaver-io/infraweaver-packages/commit/ed0a7aa67a5ed7ab445c7a686f70f94aae0c9836))
* update README and documentation for clarity on cross-repo dependencies ([604f204](https://github.com/infraweaver-io/infraweaver-packages/commit/604f204c4360c2a869102e8926c6882d754c5a50))
* update README files to reflect module exports and extraction status; clean up subprocess signal handling ([ee63fcd](https://github.com/infraweaver-io/infraweaver-packages/commit/ee63fcdbae02217146f212456e634c49932bd9ee))

## [0.1.1](https://github.com/infraweaver-io/infraweaver-packages/compare/core-v0.1.0...core-v0.1.1) (2026-08-23)


### Features

* **core:** add errorMessage helper, pinned by a shared fixture ([9d9388d](https://github.com/infraweaver-io/infraweaver-packages/commit/9d9388d9dcfe27c735afdc2c3181a733c9e651ee))
* **core:** enhance secret redaction by adding JSON-native key handling and expanding sensitive patterns ([b712d0f](https://github.com/infraweaver-io/infraweaver-packages/commit/b712d0fa8ebdf3b62355026f3595626a9987170a))
