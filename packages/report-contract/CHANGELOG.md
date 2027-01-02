# Changelog

## [0.2.10](https://github.com/arkwarden-io/arkwarden-packages/compare/report-contract-v0.2.9...report-contract-v0.2.10) (2027-01-02)


### Features

* **report-contract:** add code facts to the report and a module catalogue ([#117](https://github.com/arkwarden-io/arkwarden-packages/issues/117)) ([a57a1a6](https://github.com/arkwarden-io/arkwarden-packages/commit/a57a1a6b6c855b2bdfef3427d33d592af9ec9c8fbc866f0b6aacc2c05008bb11))

## [0.2.9](https://github.com/arkwarden-io/arkwarden-packages/compare/report-contract-v0.2.8...report-contract-v0.2.9) (2026-12-28)


### Bug Fixes

* **ci:** count only lines a read returned, run only system programs, and publish only what two builds agree on ([#103](https://github.com/arkwarden-io/arkwarden-packages/issues/103)) ([ac10d43](https://github.com/arkwarden-io/arkwarden-packages/commit/ac10d4303d7b202eefa50069af42e3ee3db78d5fc666a425093f0fc0aceea60e))

## [0.2.8](https://github.com/arkwarden-io/arkwarden-packages/compare/report-contract-v0.2.7...report-contract-v0.2.8) (2026-12-25)


### Features

* **report-contract:** let a run name the sources whose findings its report may be missing ([#92](https://github.com/arkwarden-io/arkwarden-packages/issues/92)) ([fb0b9ee](https://github.com/arkwarden-io/arkwarden-packages/commit/fb0b9ee4bee766b02bd61ab2afe3dcf77ab99953882b8e1b8267d628cd64bbf0))

## [0.2.7](https://github.com/arkwarden-io/arkwarden-packages/compare/report-contract-v0.2.6...report-contract-v0.2.7) (2026-12-23)


### Features

* **report-contract:** declare a finding's description ([#97](https://github.com/arkwarden-io/arkwarden-packages/issues/97)) ([83269e0](https://github.com/arkwarden-io/arkwarden-packages/commit/83269e06101cd73dc8f22c021dd5a8d076ec52482233dd63cce39da828ba7081))

## [0.2.6](https://github.com/arkwarden-io/arkwarden-packages/compare/report-contract-v0.2.5...report-contract-v0.2.6) (2026-12-19)


### Features

* **report-contract:** declare the providers a run used ([#87](https://github.com/arkwarden-io/arkwarden-packages/issues/87)) ([034719c](https://github.com/arkwarden-io/arkwarden-packages/commit/034719c68bc76448343d7b01db91ab7306fbbc1187052ed3eb6806a51e087a8b))

## [0.2.5](https://github.com/arkwarden-io/arkwarden-packages/compare/report-contract-v0.2.4...report-contract-v0.2.5) (2026-12-19)


### Features

* **report-contract:** declare the Action version, harness, model source and provider, and runner on a run ([#82](https://github.com/arkwarden-io/arkwarden-packages/issues/82)) ([1f80d95](https://github.com/arkwarden-io/arkwarden-packages/commit/1f80d95fd3ac97361af263a6db7c78a379291c6741bd6b0660112f28aee5632b))

## [0.2.4](https://github.com/arkwarden-io/arkwarden-packages/compare/report-contract-v0.2.3...report-contract-v0.2.4) (2026-12-16)


### Features

* **report-contract:** declare an optional run.engine block naming the program that produced a report ([#77](https://github.com/arkwarden-io/arkwarden-packages/issues/77)) ([552718e](https://github.com/arkwarden-io/arkwarden-packages/commit/552718eef9695cdd048620f1a3cc66f28b72739b0c692d703950e0bfd371d197))

## [0.2.3](https://github.com/arkwarden-io/arkwarden-packages/compare/report-contract-v0.2.2...report-contract-v0.2.3) (2026-12-11)


### Bug Fixes

* **release:** publish the tagged commit on recovery, run the cross-repo contract tests in CI, and align the licence to AGPL-3.0-only ([#38](https://github.com/arkwarden-io/arkwarden-packages/issues/38)) ([04e5c26](https://github.com/arkwarden-io/arkwarden-packages/commit/04e5c26880b87c8a81996087f34a29d6af3c2c6306ee9a80313400c719b99815))

## [0.2.2](https://github.com/arkwarden-io/arkwarden-packages/compare/report-contract-v0.2.1...report-contract-v0.2.2) (2026-12-09)


### Features

* **report-contract:** declare run.model, the AI model a run resolved ([#36](https://github.com/arkwarden-io/arkwarden-packages/issues/36)) ([66b2227](https://github.com/arkwarden-io/arkwarden-packages/commit/66b222775ddd8a92c323e27e52f4a8e1ccacd60440f8b869702ea7f1dc4f5af2))

## [0.2.1](https://github.com/arkwarden-io/arkwarden-packages/compare/report-contract-v0.2.0...report-contract-v0.2.1) (2026-12-05)


### Features

* **brand:** write the product name as ArkWarden in all text ([#17](https://github.com/arkwarden-io/arkwarden-packages/issues/17)) ([7119916](https://github.com/arkwarden-io/arkwarden-packages/commit/711991602bd4a16f2b5ee3f7bc936556ae182fca7041494b1ba1d099d380e62c))


### Refactoring

* remove unused attest, sandbox and report-contract exports ([#18](https://github.com/arkwarden-io/arkwarden-packages/issues/18)) ([607bb67](https://github.com/arkwarden-io/arkwarden-packages/commit/607bb6786e3bb4d4fea8670c8231ce0be96ab251f0c76cbe0ad0477b62cf32e5))


### Documentation

* rewrite the package READMEs ([#8](https://github.com/arkwarden-io/arkwarden-packages/issues/8)) ([7c0431b](https://github.com/arkwarden-io/arkwarden-packages/commit/7c0431bc6bc9d338df08daf3764fd4d92b0c7512f6ca768053d839cf4b52e7f1))

## [0.2.0](https://github.com/arkwarden-io/arkwarden-packages/compare/report-contract-v0.1.0...report-contract-v0.2.0) (2026-12-04)


### ⚠ BREAKING CHANGES

* publish the packages to npm under @arkwarden ([#4](https://github.com/arkwarden-io/arkwarden-packages/issues/4))

### Features

* publish the packages to npm under [@arkwarden](https://github.com/arkwarden) ([#4](https://github.com/arkwarden-io/arkwarden-packages/issues/4)) ([e12157a](https://github.com/arkwarden-io/arkwarden-packages/commit/e12157a14f40c3abf4947eb9dee747bad66e4a2742c819fccdf9d5cfd2754410))


### Bug Fixes

* **docs:** tidy package documentation ([30525b3](https://github.com/arkwarden-io/arkwarden-packages/commit/30525b34e768bd50de64d4f5a34864b5d74abdf44a468c8c10744f13252854a9))

## [0.1.0](https://github.com/arkwarden-io/arkwarden-packages/compare/report-contract-v0.2.2...report-contract-v0.1.0) (2026-12-04)


### ⚠ BREAKING CHANGES

* rename Infraweaver to Arkwarden across the shared packages and contracts ([#88](https://github.com/arkwarden-io/arkwarden-packages/issues/88))
* attest verifyBytes returns false for any non-Ed25519 key; every package uses an explicit export map instead of "./*".

### Features

* add review block and findings to report contract; enhance enums and limits for pull-request reviews ([0cef2b9](https://github.com/arkwarden-io/arkwarden-packages/commit/0cef2b9aeb499ad3d11c99de090dbd8619938bdb9ea313860c0bada3d654b55d))
* enhance CI/CD pipeline and package exports ([24913bb](https://github.com/arkwarden-io/arkwarden-packages/commit/24913bbfe7a92f2580ab077982f195d4baa84a46dafd436997c2c31d9ad3ab18))
* enhance standards report with new enums and limits; add workflow linting ([839a4fa](https://github.com/arkwarden-io/arkwarden-packages/commit/839a4fafef6fc19a3288304dc5169c169127b06564d6539135cc8838ca9b7c7a))
* **policy-spec:** add policy rule specification module with validation and evaluation logic ([28fd24e](https://github.com/arkwarden-io/arkwarden-packages/commit/28fd24e115efb79824f036e47046426cfe8ee3b854427afad49f414ef562060d))
* **policy-spec:** add TypeScript configuration for building the package ([28fd24e](https://github.com/arkwarden-io/arkwarden-packages/commit/28fd24e115efb79824f036e47046426cfe8ee3b854427afad49f414ef562060d))
* **report-contract:** add inconclusive to the review gate verdicts ([#81](https://github.com/arkwarden-io/arkwarden-packages/issues/81)) ([5328ea6](https://github.com/arkwarden-io/arkwarden-packages/commit/5328ea685d8591261680c38c6d898e683986f74947036b994f257d68ee7805c7))
* **report-contract:** carry every cap the Cloud enforces in WIRE_LIMITS and add clipField ([#58](https://github.com/arkwarden-io/arkwarden-packages/issues/58)) ([d9a13e5](https://github.com/arkwarden-io/arkwarden-packages/commit/d9a13e503da3c314c1baf5ad9011c360c0dae9a2364b8e68b4edb5cf2424e34b))
* **report-contract:** create report contract package with enums, controls, limits, and posture derivations ([c5f54c9](https://github.com/arkwarden-io/arkwarden-packages/commit/c5f54c929aaeee2d24339e14e7393b36a311864916e1506bb7dec06e932f56f4))
* **report-contract:** declare a cloud finding's scanner uid, resource id and Import outcome ([#82](https://github.com/arkwarden-io/arkwarden-packages/issues/82)) ([f4f152e](https://github.com/arkwarden-io/arkwarden-packages/commit/f4f152ef1e85b3cc3de4eb27ebca40c6adea381ea293bbecd8177fbff5d95948))
* **report-contract:** enhance capWire function to include truncation marker and update documentation ([64bb9a2](https://github.com/arkwarden-io/arkwarden-packages/commit/64bb9a2512f87b7d81448f6e7bd31d52ab5c80623a0f70c6423905eccbf68ced))


### Bug Fixes

* keep capWire well formed, return validateSpec errors instead of throwing, and bound the pattern cache ([#53](https://github.com/arkwarden-io/arkwarden-packages/issues/53)) ([53993e8](https://github.com/arkwarden-io/arkwarden-packages/commit/53993e861a0cb3ba2292574ae748506f31659fa086f8dabf93925db1a9c62380))
* publish the packages under the [@arkwarden-io](https://github.com/arkwarden-io) scope, so their dependencies resolve by the new names ([#86](https://github.com/arkwarden-io/arkwarden-packages/issues/86)) ([9becdde](https://github.com/arkwarden-io/arkwarden-packages/commit/9becdde6f209e04020105b2b8d32f27365866c4283e2b063cbe0b73542011875))
* remove barrel exports from models, policy-spec, report-contract, and sandbox packages ([e0df6df](https://github.com/arkwarden-io/arkwarden-packages/commit/e0df6dfb58528b7623a7da17c98730d69b56597f13ffcff6f78f97f2e2d56b0e))
* **report-contract:** adjust imports and exports for better module structure ([28fd24e](https://github.com/arkwarden-io/arkwarden-packages/commit/28fd24e115efb79824f036e47046426cfe8ee3b854427afad49f414ef562060d))
* **report-contract:** clean up imports and formatting in contract and controls modules ([28fd24e](https://github.com/arkwarden-io/arkwarden-packages/commit/28fd24e115efb79824f036e47046426cfe8ee3b854427afad49f414ef562060d))
* **report-contract:** improve posture module imports for clarity ([28fd24e](https://github.com/arkwarden-io/arkwarden-packages/commit/28fd24e115efb79824f036e47046426cfe8ee3b854427afad49f414ef562060d))
* review fixes and remaining tracker items ([#68](https://github.com/arkwarden-io/arkwarden-packages/issues/68)) ([3e44839](https://github.com/arkwarden-io/arkwarden-packages/commit/3e448399b4a867f610acae776505758e8f16d9eaf7af0fd556b44cd1111c8f2d))
* **vitest:** update alias regex to support hyphenated package names ([28fd24e](https://github.com/arkwarden-io/arkwarden-packages/commit/28fd24e115efb79824f036e47046426cfe8ee3b854427afad49f414ef562060d))


### Refactoring

* **report-contract:** streamline control IDs and field mappings in contract ([28fd24e](https://github.com/arkwarden-io/arkwarden-packages/commit/28fd24e115efb79824f036e47046426cfe8ee3b854427afad49f414ef562060d))
* update README files to reflect module exports and extraction status; clean up subprocess signal handling ([653696a](https://github.com/arkwarden-io/arkwarden-packages/commit/653696a001763b198ea79672868276a3620b202ee7ee0e4d6ac081f3e8834e58))


### Documentation

* license all eight packages under AGPL-3.0-or-later ([#79](https://github.com/arkwarden-io/arkwarden-packages/issues/79)) ([4a92abe](https://github.com/arkwarden-io/arkwarden-packages/commit/4a92abedc0c071e68f96cb69d7f604104be54f212659981ffc0ddbdef63c6650))
* list each package's own breaking changes in its changelog ([#78](https://github.com/arkwarden-io/arkwarden-packages/issues/78)) ([51dd8e9](https://github.com/arkwarden-io/arkwarden-packages/commit/51dd8e97986dfe77491743ba39f9e914ae663bf09704ffff3d2a6cb90954b59c))
* use the Infraweaver Action and Infraweaver MCP server names ([#80](https://github.com/arkwarden-io/arkwarden-packages/issues/80)) ([335e8ce](https://github.com/arkwarden-io/arkwarden-packages/commit/335e8ce45b094ecc57509c271f1bd6f374c273f8e1d622c349be63f690916934))


### Chores

* rename Infraweaver to Arkwarden across the shared packages and contracts ([#88](https://github.com/arkwarden-io/arkwarden-packages/issues/88)) ([61c8969](https://github.com/arkwarden-io/arkwarden-packages/commit/61c89699f82d0b13bda5678685de1ded5a0c12d71028544140ba8e43ea5059b1))

## Changelog
