# Changelog

## [0.2.10](https://github.com/arkwarden-io/arkwarden-packages/compare/crosswalk-v0.2.9...crosswalk-v0.2.10) (2027-01-02)


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @arkwarden/report-contract bumped to 0.2.10

## [0.2.9](https://github.com/arkwarden-io/arkwarden-packages/compare/crosswalk-v0.2.8...crosswalk-v0.2.9) (2026-12-28)


### Bug Fixes

* **ci:** count only lines a read returned, run only system programs, and publish only what two builds agree on ([#103](https://github.com/arkwarden-io/arkwarden-packages/issues/103)) ([ac10d43](https://github.com/arkwarden-io/arkwarden-packages/commit/ac10d4303d7b202eefa50069af42e3ee3db78d5fc666a425093f0fc0aceea60e))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @arkwarden/report-contract bumped to 0.2.9

## [0.2.8](https://github.com/arkwarden-io/arkwarden-packages/compare/crosswalk-v0.2.7...crosswalk-v0.2.8) (2026-12-25)


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @arkwarden/report-contract bumped to 0.2.8

## [0.2.7](https://github.com/arkwarden-io/arkwarden-packages/compare/crosswalk-v0.2.6...crosswalk-v0.2.7) (2026-12-24)


### Bug Fixes

* **crosswalk:** name Cyber Essentials v3.3 (April 2026) as the mapped revision ([#100](https://github.com/arkwarden-io/arkwarden-packages/issues/100)) ([8359be1](https://github.com/arkwarden-io/arkwarden-packages/commit/8359be1ae1b1c0a91e856d9030602c8269047e769d2273a0aba88f6ba2e950c4))

## [0.2.6](https://github.com/arkwarden-io/arkwarden-packages/compare/crosswalk-v0.2.5...crosswalk-v0.2.6) (2026-12-23)


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @arkwarden/report-contract bumped to 0.2.7

## [0.2.5](https://github.com/arkwarden-io/arkwarden-packages/compare/crosswalk-v0.2.4...crosswalk-v0.2.5) (2026-12-19)


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @arkwarden/report-contract bumped to 0.2.6

## [0.2.4](https://github.com/arkwarden-io/arkwarden-packages/compare/crosswalk-v0.2.3...crosswalk-v0.2.4) (2026-12-19)


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @arkwarden/report-contract bumped to 0.2.5

## [0.2.3](https://github.com/arkwarden-io/arkwarden-packages/compare/crosswalk-v0.2.2...crosswalk-v0.2.3) (2026-12-17)


### Features

* **crosswalk:** add a mapping subpath that labels a finding with the controls it evidences and scores Cyber Essentials ([#79](https://github.com/arkwarden-io/arkwarden-packages/issues/79)) ([e9f4fbc](https://github.com/arkwarden-io/arkwarden-packages/commit/e9f4fbc272686bbbccac0ba54a91f6137e5b484cededbe32fa60c9c2eb8619e3))

## [0.2.2](https://github.com/arkwarden-io/arkwarden-packages/compare/crosswalk-v0.2.1...crosswalk-v0.2.2) (2026-12-11)


### Bug Fixes

* **release:** publish the tagged commit on recovery, run the cross-repo contract tests in CI, and align the licence to AGPL-3.0-only ([#38](https://github.com/arkwarden-io/arkwarden-packages/issues/38)) ([04e5c26](https://github.com/arkwarden-io/arkwarden-packages/commit/04e5c26880b87c8a81996087f34a29d6af3c2c6306ee9a80313400c719b99815))

## [0.2.1](https://github.com/arkwarden-io/arkwarden-packages/compare/crosswalk-v0.2.0...crosswalk-v0.2.1) (2026-12-05)


### Documentation

* rewrite the package READMEs ([#8](https://github.com/arkwarden-io/arkwarden-packages/issues/8)) ([7c0431b](https://github.com/arkwarden-io/arkwarden-packages/commit/7c0431bc6bc9d338df08daf3764fd4d92b0c7512f6ca768053d839cf4b52e7f1))

## [0.2.0](https://github.com/arkwarden-io/arkwarden-packages/compare/crosswalk-v0.1.0...crosswalk-v0.2.0) (2026-12-04)


### ⚠ BREAKING CHANGES

* publish the packages to npm under @arkwarden ([#4](https://github.com/arkwarden-io/arkwarden-packages/issues/4))

### Features

* publish the packages to npm under [@arkwarden](https://github.com/arkwarden) ([#4](https://github.com/arkwarden-io/arkwarden-packages/issues/4)) ([e12157a](https://github.com/arkwarden-io/arkwarden-packages/commit/e12157a14f40c3abf4947eb9dee747bad66e4a2742c819fccdf9d5cfd2754410))


### Bug Fixes

* **docs:** tidy package documentation ([30525b3](https://github.com/arkwarden-io/arkwarden-packages/commit/30525b34e768bd50de64d4f5a34864b5d74abdf44a468c8c10744f13252854a9))

## [0.1.0](https://github.com/arkwarden-io/arkwarden-packages/compare/crosswalk-v2.0.2...crosswalk-v0.1.0) (2026-12-04)


### ⚠ BREAKING CHANGES

* rename Infraweaver to Arkwarden across the shared packages and contracts ([#88](https://github.com/arkwarden-io/arkwarden-packages/issues/88))
* attest verifyBytes returns false for any non-Ed25519 key; every package uses an explicit export map instead of "./*".

### Features

* add content-hash.json for evidence bundle canonicalisation and update README; remove deprecated attest/contentHash re-export ([90655dc](https://github.com/arkwarden-io/arkwarden-packages/commit/90655dc65dc3373c459fa99b219b752cea62c30a1ffb4e5d9016830aeca23089))
* enhance CI/CD pipeline and package exports ([24913bb](https://github.com/arkwarden-io/arkwarden-packages/commit/24913bbfe7a92f2580ab077982f195d4baa84a46dafd436997c2c31d9ad3ab18))
* **policy-spec:** add policy rule specification module with validation and evaluation logic ([28fd24e](https://github.com/arkwarden-io/arkwarden-packages/commit/28fd24e115efb79824f036e47046426cfe8ee3b854427afad49f414ef562060d))
* **policy-spec:** add TypeScript configuration for building the package ([28fd24e](https://github.com/arkwarden-io/arkwarden-packages/commit/28fd24e115efb79824f036e47046426cfe8ee3b854427afad49f414ef562060d))


### Bug Fixes

* publish the packages under the [@arkwarden-io](https://github.com/arkwarden-io) scope, so their dependencies resolve by the new names ([#86](https://github.com/arkwarden-io/arkwarden-packages/issues/86)) ([9becdde](https://github.com/arkwarden-io/arkwarden-packages/commit/9becdde6f209e04020105b2b8d32f27365866c4283e2b063cbe0b73542011875))
* remove barrel exports from models, policy-spec, report-contract, and sandbox packages ([e0df6df](https://github.com/arkwarden-io/arkwarden-packages/commit/e0df6dfb58528b7623a7da17c98730d69b56597f13ffcff6f78f97f2e2d56b0e))
* **report-contract:** adjust imports and exports for better module structure ([28fd24e](https://github.com/arkwarden-io/arkwarden-packages/commit/28fd24e115efb79824f036e47046426cfe8ee3b854427afad49f414ef562060d))
* **report-contract:** clean up imports and formatting in contract and controls modules ([28fd24e](https://github.com/arkwarden-io/arkwarden-packages/commit/28fd24e115efb79824f036e47046426cfe8ee3b854427afad49f414ef562060d))
* **report-contract:** improve posture module imports for clarity ([28fd24e](https://github.com/arkwarden-io/arkwarden-packages/commit/28fd24e115efb79824f036e47046426cfe8ee3b854427afad49f414ef562060d))
* review fixes and remaining tracker items ([#68](https://github.com/arkwarden-io/arkwarden-packages/issues/68)) ([3e44839](https://github.com/arkwarden-io/arkwarden-packages/commit/3e448399b4a867f610acae776505758e8f16d9eaf7af0fd556b44cd1111c8f2d))
* **vitest:** update alias regex to support hyphenated package names ([28fd24e](https://github.com/arkwarden-io/arkwarden-packages/commit/28fd24e115efb79824f036e47046426cfe8ee3b854427afad49f414ef562060d))


### Refactoring

* **report-contract:** streamline control IDs and field mappings in contract ([28fd24e](https://github.com/arkwarden-io/arkwarden-packages/commit/28fd24e115efb79824f036e47046426cfe8ee3b854427afad49f414ef562060d))


### Documentation

* license all eight packages under AGPL-3.0-or-later ([#79](https://github.com/arkwarden-io/arkwarden-packages/issues/79)) ([4a92abe](https://github.com/arkwarden-io/arkwarden-packages/commit/4a92abedc0c071e68f96cb69d7f604104be54f212659981ffc0ddbdef63c6650))
* list each package's own breaking changes in its changelog ([#78](https://github.com/arkwarden-io/arkwarden-packages/issues/78)) ([51dd8e9](https://github.com/arkwarden-io/arkwarden-packages/commit/51dd8e97986dfe77491743ba39f9e914ae663bf09704ffff3d2a6cb90954b59c))
* use the Infraweaver Action and Infraweaver MCP server names ([#80](https://github.com/arkwarden-io/arkwarden-packages/issues/80)) ([335e8ce](https://github.com/arkwarden-io/arkwarden-packages/commit/335e8ce45b094ecc57509c271f1bd6f374c273f8e1d622c349be63f690916934))


### Chores

* rename Infraweaver to Arkwarden across the shared packages and contracts ([#88](https://github.com/arkwarden-io/arkwarden-packages/issues/88)) ([61c8969](https://github.com/arkwarden-io/arkwarden-packages/commit/61c89699f82d0b13bda5678685de1ded5a0c12d71028544140ba8e43ea5059b1))

## Changelog
