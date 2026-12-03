# Changelog

## 0.2.2 (2026-12-03)

### Bug Fixes

* publish under the `@arkwarden-io` scope, so dependencies resolve by their new names

## [0.2.1](https://github.com/infraweaver-io/infraweaver-packages/compare/models-v0.2.0...models-v0.2.1) (2026-12-01)


### Bug Fixes

* **models:** fold retired o3 and Moonshot K2 onto live models, and point Zen and OpenRouter K3 at K3.1 Pro ([#83](https://github.com/infraweaver-io/infraweaver-packages/issues/83)) ([d008717](https://github.com/infraweaver-io/infraweaver-packages/commit/d0087173f0b6c236b1e4f680f1411273d2fb0577))
* pass the shared git object store through filterEnv and move Haiku and Gemini Pro to the current models ([#73](https://github.com/infraweaver-io/infraweaver-packages/issues/73)) ([1da4686](https://github.com/infraweaver-io/infraweaver-packages/commit/1da4686c7ed35803cd4155d8dfbe640000ccb052))


### Documentation

* license all eight packages under AGPL-3.0-or-later ([#79](https://github.com/infraweaver-io/infraweaver-packages/issues/79)) ([6cef5e3](https://github.com/infraweaver-io/infraweaver-packages/commit/6cef5e3545c682ed0f81b34f192ec9f17fc70366))

## [0.2.0](https://github.com/infraweaver-io/infraweaver-packages/compare/models-v0.1.7...models-v0.2.0) (2026-11-20)


### ⚠ BREAKING CHANGES

* models drops the aliases of retired models: `gpt-codex`, `gpt-codex-mini`, `deepseek-reasoner`, `deepseek-chat`, `grok-fast` and `grok-code-fast`.
* models no longer exposes `monotonicQuota` as a public subpath, and refuses NaN or negative quota limits.
* models `RunCostQuota` and `RunTokenQuota` require `unusable()`, and `ModelAlias` gains required fallback fields.
* models uses an explicit export map instead of `./*`, so only `./catalog`, `./costQuota`, `./tokenQuota`, `./usage` and `./package.json` resolve and a deep import of any other path fails.

### Features

* **models:** export the cache read note and describe all eight packages ([#40](https://github.com/infraweaver-io/infraweaver-packages/issues/40)) ([f26ff29](https://github.com/infraweaver-io/infraweaver-packages/commit/f26ff29fd0557c28dec1ee0c9c5d01ca0bc4f848))
* **models:** repoint Zen's Gemini Pro, flag temporary redirects and follow fallbacks in resolveModelSlug ([#56](https://github.com/infraweaver-io/infraweaver-packages/issues/56)) ([57fa955](https://github.com/infraweaver-io/infraweaver-packages/commit/57fa9553bab6f9f92d0d29d45e76abc643a5e451))
* **models:** tell an unset spend limit from an unreadable one and count unpriced observations ([#52](https://github.com/infraweaver-io/infraweaver-packages/issues/52)) ([427f7fb](https://github.com/infraweaver-io/infraweaver-packages/commit/427f7fbffab378774e745e47c3bde60e994c6ba5))


### Bug Fixes

* **models:** repoint opencode/kimi-k2 to kimi-k2.7-code and retire openrouter/o4-mini ([#60](https://github.com/infraweaver-io/infraweaver-packages/issues/60)) ([e95f24a](https://github.com/infraweaver-io/infraweaver-packages/commit/e95f24aed6054d65397f1cb6f718e59076ce196a))
* review fixes and remaining tracker items ([#68](https://github.com/infraweaver-io/infraweaver-packages/issues/68)) ([ab71138](https://github.com/infraweaver-io/infraweaver-packages/commit/ab71138a848689a343342c623d23f0f4d8a37d33))


### Documentation

* state what the git guards and keyless signing do not cover, and fix the stale package notes ([#61](https://github.com/infraweaver-io/infraweaver-packages/issues/61)) ([6752aa6](https://github.com/infraweaver-io/infraweaver-packages/commit/6752aa66bd38008998a9a691254e73eae0ab43fc))

## [0.1.7](https://github.com/infraweaver-io/infraweaver-packages/compare/models-v0.1.6...models-v0.1.7) (2026-10-05)


### Bug Fixes

* **models:** count cache reads at a tenth against the token quota ([#20](https://github.com/infraweaver-io/infraweaver-packages/issues/20)) ([a9491e2](https://github.com/infraweaver-io/infraweaver-packages/commit/a9491e2913b2c7a698efca4380e2d3acc11dd4d6))

## [0.1.6](https://github.com/infraweaver-io/infraweaver-packages/compare/models-v0.1.5...models-v0.1.6) (2026-10-03)


### Features

* add explicit handling for Claude Fable requests and update model visibility ([89f2ec0](https://github.com/infraweaver-io/infraweaver-packages/commit/89f2ec0f43bdf1755bc6daf452f2674180ffb2f3))
* enhance CI/CD pipeline and package exports ([6aff786](https://github.com/infraweaver-io/infraweaver-packages/commit/6aff786ee554eb7a2532b7cd9f39684811c62750))
* update model versioning for Claude Opus and Sonnet to 5.5 ([a98f0a5](https://github.com/infraweaver-io/infraweaver-packages/commit/a98f0a5e72a076d325cea6c93242dabcc717dd62))

## [0.1.5](https://github.com/infraweaver-io/infraweaver-packages/compare/models-v0.1.4...models-v0.1.5) (2026-10-01)


### Features

* add review block and findings to report contract; enhance enums and limits for pull-request reviews ([bc3cef3](https://github.com/infraweaver-io/infraweaver-packages/commit/bc3cef318876867b79cfba7a5fb246217079f5d0))
* enhance gitAuth functionality with verifiedGitPath and improve path resolution in sandbox ([d1074fd](https://github.com/infraweaver-io/infraweaver-packages/commit/d1074fd5e97fdf112f079f0628aecf0c615112ec))
* update model resolutions to reflect new versioning and enhance validation rules ([f25bc94](https://github.com/infraweaver-io/infraweaver-packages/commit/f25bc948d3b8f873aec5d636bb71ec22603a2398))

## [0.1.4](https://github.com/infraweaver-io/infraweaver-packages/compare/models-v0.1.3...models-v0.1.4) (2026-09-08)


### Features

* update model resolutions and aliases for GPT and Claude series; add Vercel AI Gateway support ([0f4b442](https://github.com/infraweaver-io/infraweaver-packages/commit/0f4b44275e190bab88f31bf8f402f19fc18d01f5))

## [0.1.3](https://github.com/infraweaver-io/infraweaver-packages/compare/models-v0.1.2...models-v0.1.3) (2026-09-01)


### Bug Fixes

* remove barrel exports from models, policy-spec, report-contract, and sandbox packages ([e0e0dad](https://github.com/infraweaver-io/infraweaver-packages/commit/e0e0dadef17340ad49cdc298524ece7b10695291))

## [0.1.2](https://github.com/infraweaver-io/infraweaver-packages/compare/models-v0.1.1...models-v0.1.2) (2026-08-19)


### Features

* add attestations permission for release creation and implement formatCostUsd tests ([02e7fee](https://github.com/infraweaver-io/infraweaver-packages/commit/02e7feedaea98e157fdb00ec11b197ab403a29a7))

## [0.1.1](https://github.com/infraweaver-io/infraweaver-packages/compare/models-v0.1.0...models-v0.1.1) (2026-08-18)


### Features

* add agent usage tracking and cost formatting ([cfe143a](https://github.com/infraweaver-io/infraweaver-packages/commit/cfe143a0bf7cc65903df96c85e4b982a0b424629))
* enhance path safety checks ([cfe143a](https://github.com/infraweaver-io/infraweaver-packages/commit/cfe143a0bf7cc65903df96c85e4b982a0b424629))
* establish write-time policy management ([cfe143a](https://github.com/infraweaver-io/infraweaver-packages/commit/cfe143a0bf7cc65903df96c85e4b982a0b424629))
* implement glob matching functionality ([cfe143a](https://github.com/infraweaver-io/infraweaver-packages/commit/cfe143a0bf7cc65903df96c85e4b982a0b424629))
