# Changelog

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
