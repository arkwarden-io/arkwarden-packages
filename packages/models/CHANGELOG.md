# Changelog

## [0.2.6](https://github.com/arkwarden-io/arkwarden-packages/compare/models-v0.2.5...models-v0.2.6) (2026-12-26)


### Bug Fixes

* **ci:** count only lines a read returned, run only system programs, and publish only what two builds agree on ([#103](https://github.com/arkwarden-io/arkwarden-packages/issues/103)) ([ac10d43](https://github.com/arkwarden-io/arkwarden-packages/commit/ac10d4303d7b202eefa50069af42e3ee3db78d5fc666a425093f0fc0aceea60e))

## [0.2.5](https://github.com/arkwarden-io/arkwarden-packages/compare/models-v0.2.4...models-v0.2.5) (2026-12-19)


### Features

* **models:** resolve GPT Astra and GPT Sol to GPT-6.3 Astra and GPT-6.2 Sol on every route ([#84](https://github.com/arkwarden-io/arkwarden-packages/issues/84)) ([2d4647b](https://github.com/arkwarden-io/arkwarden-packages/commit/2d4647b86545bd9ed5026a2c39d6944a660c0cf728709c230284be8db011fbec))

## [0.2.4](https://github.com/arkwarden-io/arkwarden-packages/compare/models-v0.2.3...models-v0.2.4) (2026-12-13)


### Bug Fixes

* **models:** fold Zen's retired gpt-5-nano forward onto GPT Luna ([#52](https://github.com/arkwarden-io/arkwarden-packages/issues/52)) ([5db2110](https://github.com/arkwarden-io/arkwarden-packages/commit/5db2110910ca5153021f2dc0b61d6635b8c62c06ea845f20189bbaae5503c195))

## [0.2.3](https://github.com/arkwarden-io/arkwarden-packages/compare/models-v0.2.2...models-v0.2.3) (2026-12-11)


### Bug Fixes

* **release:** publish the tagged commit on recovery, run the cross-repo contract tests in CI, and align the licence to AGPL-3.0-only ([#38](https://github.com/arkwarden-io/arkwarden-packages/issues/38)) ([04e5c26](https://github.com/arkwarden-io/arkwarden-packages/commit/04e5c26880b87c8a81996087f34a29d6af3c2c6306ee9a80313400c719b99815))
* **sandbox:** kill SIGTERM-ignoring process groups, deny current credential files and runner command files, and keep credential pointers out of child env ([#39](https://github.com/arkwarden-io/arkwarden-packages/issues/39)) ([d67e5f6](https://github.com/arkwarden-io/arkwarden-packages/commit/d67e5f6a7a73ae4bf4077827d6ac361b866f815187b3fae7caef25c9e6fa2922))

## [0.2.2](https://github.com/arkwarden-io/arkwarden-packages/compare/models-v0.2.1...models-v0.2.2) (2026-12-06)


### Features

* **models:** resolve Claude Fable to 5.2 on Anthropic and OpenCode Zen ([#24](https://github.com/arkwarden-io/arkwarden-packages/issues/24)) ([e5c0455](https://github.com/arkwarden-io/arkwarden-packages/commit/e5c0455beff14a03c63f25fe0ce5669a4aa3dbe39603b0ea9652fc25c8ebfc8b))

## [0.2.1](https://github.com/arkwarden-io/arkwarden-packages/compare/models-v0.2.0...models-v0.2.1) (2026-12-05)


### Features

* **brand:** write the product name as ArkWarden in all text ([#17](https://github.com/arkwarden-io/arkwarden-packages/issues/17)) ([7119916](https://github.com/arkwarden-io/arkwarden-packages/commit/711991602bd4a16f2b5ee3f7bc936556ae182fca7041494b1ba1d099d380e62c))


### Documentation

* rewrite the package READMEs ([#8](https://github.com/arkwarden-io/arkwarden-packages/issues/8)) ([7c0431b](https://github.com/arkwarden-io/arkwarden-packages/commit/7c0431bc6bc9d338df08daf3764fd4d92b0c7512f6ca768053d839cf4b52e7f1))

## [0.2.0](https://github.com/arkwarden-io/arkwarden-packages/compare/models-v0.1.0...models-v0.2.0) (2026-12-04)


### ⚠ BREAKING CHANGES

* publish the packages to npm under @arkwarden ([#4](https://github.com/arkwarden-io/arkwarden-packages/issues/4))

### Features

* publish the packages to npm under [@arkwarden](https://github.com/arkwarden) ([#4](https://github.com/arkwarden-io/arkwarden-packages/issues/4)) ([e12157a](https://github.com/arkwarden-io/arkwarden-packages/commit/e12157a14f40c3abf4947eb9dee747bad66e4a2742c819fccdf9d5cfd2754410))


### Bug Fixes

* **docs:** tidy package documentation ([30525b3](https://github.com/arkwarden-io/arkwarden-packages/commit/30525b34e768bd50de64d4f5a34864b5d74abdf44a468c8c10744f13252854a9))
* **models:** simplify model selection ([#7](https://github.com/arkwarden-io/arkwarden-packages/issues/7)) ([b447964](https://github.com/arkwarden-io/arkwarden-packages/commit/b4479646b579600e7ca9e67c7a60cc656f5f09c20d780940e617f1db819d4cae))

## [0.1.0](https://github.com/arkwarden-io/arkwarden-packages/compare/models-v0.2.2...models-v0.1.0) (2026-12-04)


### ⚠ BREAKING CHANGES

* rename Infraweaver to Arkwarden across the shared packages and contracts ([#88](https://github.com/arkwarden-io/arkwarden-packages/issues/88))
* attest verifyBytes returns false for any non-Ed25519 key; every package uses an explicit export map instead of "./*".

### Features

* add agent usage tracking and cost formatting ([fd13491](https://github.com/arkwarden-io/arkwarden-packages/commit/fd1349190bb4296b675784b4a330a67ceb6d88a2b93cdb7a03b290d66e4531da))
* add attestations permission for release creation and implement formatCostUsd tests ([5471e1b](https://github.com/arkwarden-io/arkwarden-packages/commit/5471e1b37e3397035f03e6a384f83d56f8660a0d9608f3bf2ce6759b2b60be56))
* add explicit handling for Claude Fable requests and update model visibility ([173c0a8](https://github.com/arkwarden-io/arkwarden-packages/commit/173c0a88988caf1115a36bdd9adb70a35e4db148a69dff503959e06ea0914c69))
* add review block and findings to report contract; enhance enums and limits for pull-request reviews ([0cef2b9](https://github.com/arkwarden-io/arkwarden-packages/commit/0cef2b9aeb499ad3d11c99de090dbd8619938bdb9ea313860c0bada3d654b55d))
* enhance CI/CD pipeline and package exports ([24913bb](https://github.com/arkwarden-io/arkwarden-packages/commit/24913bbfe7a92f2580ab077982f195d4baa84a46dafd436997c2c31d9ad3ab18))
* enhance gitAuth functionality with verifiedGitPath and improve path resolution in sandbox ([d83d052](https://github.com/arkwarden-io/arkwarden-packages/commit/d83d052fed72588d4d8cd0cfa71a2f2b7807f2fb4683a09a6b227e613afafffc))
* enhance path safety checks ([fd13491](https://github.com/arkwarden-io/arkwarden-packages/commit/fd1349190bb4296b675784b4a330a67ceb6d88a2b93cdb7a03b290d66e4531da))
* establish write-time policy management ([fd13491](https://github.com/arkwarden-io/arkwarden-packages/commit/fd1349190bb4296b675784b4a330a67ceb6d88a2b93cdb7a03b290d66e4531da))
* implement glob matching functionality ([fd13491](https://github.com/arkwarden-io/arkwarden-packages/commit/fd1349190bb4296b675784b4a330a67ceb6d88a2b93cdb7a03b290d66e4531da))
* initial commit ([1c87d83](https://github.com/arkwarden-io/arkwarden-packages/commit/1c87d83ffc741432758858edc8ed6c7e4d6076a01b943261e69c3f1cfc1399cf))
* **models:** export the cache read note and describe all eight packages ([#40](https://github.com/arkwarden-io/arkwarden-packages/issues/40)) ([7528545](https://github.com/arkwarden-io/arkwarden-packages/commit/7528545913a5ef4c1e1fbda81e3092f9677f054139b0bf0ed849fcff6f4876dd))
* **models:** repoint Zen's Gemini Pro, flag temporary redirects and follow fallbacks in resolveModelSlug ([#56](https://github.com/arkwarden-io/arkwarden-packages/issues/56)) ([ef6afb0](https://github.com/arkwarden-io/arkwarden-packages/commit/ef6afb0f591db4344164611bfc47e14f44aaf29eae3dbc47bf1c62702e488272))
* **models:** tell an unset spend limit from an unreadable one and count unpriced observations ([#52](https://github.com/arkwarden-io/arkwarden-packages/issues/52)) ([afbf4bb](https://github.com/arkwarden-io/arkwarden-packages/commit/afbf4bb9ccb69da6c4299f84c80a4866a2f230e3a7be2de824289b281fba412f))
* update model resolutions and aliases for GPT and Claude series; add Vercel AI Gateway support ([3b18555](https://github.com/arkwarden-io/arkwarden-packages/commit/3b185557e88c1a173750661990f9876b6c4d70fa592dfc7ff1f1907657405264))
* update model resolutions to reflect new versioning and enhance validation rules ([4e58a39](https://github.com/arkwarden-io/arkwarden-packages/commit/4e58a39fd751e0aad62193e1349fb1b5666f9234063ca071b8cfb3ec12eebf60))
* update model versioning for Claude Opus and Sonnet to 5.5 ([d607b8f](https://github.com/arkwarden-io/arkwarden-packages/commit/d607b8fd6a62a90b723cbda8d048ce1d7978e0058672d9760f0e7177e01a4755))


### Bug Fixes

* **models:** count cache reads at a tenth against the token quota ([#20](https://github.com/arkwarden-io/arkwarden-packages/issues/20)) ([1312811](https://github.com/arkwarden-io/arkwarden-packages/commit/13128117a6a99ae027e7a4265482f6ec48eb2fcbf87591a5724431d1b13b0983))
* **models:** fold retired o3 and Moonshot K2 onto live models, and point Zen and OpenRouter K3 at K3.1 Pro ([#83](https://github.com/arkwarden-io/arkwarden-packages/issues/83)) ([7bb1c18](https://github.com/arkwarden-io/arkwarden-packages/commit/7bb1c1828d0bbe9b07203ddc9c3a53dd6c14906860ca6bfb00e3af7d9c4aa2b5))
* **models:** repoint opencode/kimi-k2 to kimi-k2.7-code and retire openrouter/o4-mini ([#60](https://github.com/arkwarden-io/arkwarden-packages/issues/60)) ([6d9fbfa](https://github.com/arkwarden-io/arkwarden-packages/commit/6d9fbfa7b5f60de4494d1ec60598cf194c51d1dd538fe2af36d54da1fcff3bff))
* **models:** resolve Gemini Pro to gemini-4-carbon, since models.dev deprecated gemini-4-argon ([#89](https://github.com/arkwarden-io/arkwarden-packages/issues/89)) ([28d33b2](https://github.com/arkwarden-io/arkwarden-packages/commit/28d33b2755bcd538ea33cb4e030c6c733a85ea37e6883f01185892a31a503ef6))
* pass the shared git object store through filterEnv and move Haiku and Gemini Pro to the current models ([#73](https://github.com/arkwarden-io/arkwarden-packages/issues/73)) ([59f4d2b](https://github.com/arkwarden-io/arkwarden-packages/commit/59f4d2b53a5fb8540c24b3072255b726d80699ddf1d92702a657efa884aef75b))
* publish the packages under the [@arkwarden-io](https://github.com/arkwarden-io) scope, so their dependencies resolve by the new names ([#86](https://github.com/arkwarden-io/arkwarden-packages/issues/86)) ([9becdde](https://github.com/arkwarden-io/arkwarden-packages/commit/9becdde6f209e04020105b2b8d32f27365866c4283e2b063cbe0b73542011875))
* remove barrel exports from models, policy-spec, report-contract, and sandbox packages ([e0df6df](https://github.com/arkwarden-io/arkwarden-packages/commit/e0df6dfb58528b7623a7da17c98730d69b56597f13ffcff6f78f97f2e2d56b0e))
* review fixes and remaining tracker items ([#68](https://github.com/arkwarden-io/arkwarden-packages/issues/68)) ([3e44839](https://github.com/arkwarden-io/arkwarden-packages/commit/3e448399b4a867f610acae776505758e8f16d9eaf7af0fd556b44cd1111c8f2d))


### Documentation

* license all eight packages under AGPL-3.0-or-later ([#79](https://github.com/arkwarden-io/arkwarden-packages/issues/79)) ([4a92abe](https://github.com/arkwarden-io/arkwarden-packages/commit/4a92abedc0c071e68f96cb69d7f604104be54f212659981ffc0ddbdef63c6650))
* list each package's own breaking changes in its changelog ([#78](https://github.com/arkwarden-io/arkwarden-packages/issues/78)) ([51dd8e9](https://github.com/arkwarden-io/arkwarden-packages/commit/51dd8e97986dfe77491743ba39f9e914ae663bf09704ffff3d2a6cb90954b59c))
* state what the git guards and keyless signing do not cover, and fix the stale package notes ([#61](https://github.com/arkwarden-io/arkwarden-packages/issues/61)) ([17faf85](https://github.com/arkwarden-io/arkwarden-packages/commit/17faf85d410d74be29dbe46a37d9fce5840d90c7c8ba407b3ca1d3ec3dc0779b))


### Chores

* rename Infraweaver to Arkwarden across the shared packages and contracts ([#88](https://github.com/arkwarden-io/arkwarden-packages/issues/88)) ([61c8969](https://github.com/arkwarden-io/arkwarden-packages/commit/61c89699f82d0b13bda5678685de1ded5a0c12d71028544140ba8e43ea5059b1))

## Changelog
