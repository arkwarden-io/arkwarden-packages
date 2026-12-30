# Changelog

## [0.3.7](https://github.com/arkwarden-io/arkwarden-packages/compare/core-v0.3.6...core-v0.3.7) (2026-12-30)


### Bug Fixes

* redact secret-named plan values and apply required attributes to every block ([#112](https://github.com/arkwarden-io/arkwarden-packages/issues/112)) ([84bfd9f](https://github.com/arkwarden-io/arkwarden-packages/commit/84bfd9faac15b7365fcc2095e8422cfc129a5d88e6261d77ef633ba1bcb91809))
* seal the tool cache, hide ssh-agent and switch off hooks in repository configuration ([#115](https://github.com/arkwarden-io/arkwarden-packages/issues/115)) ([eb9c302](https://github.com/arkwarden-io/arkwarden-packages/commit/eb9c302ae5264668ed466242664708e5d9d8cbbeb7eb251121a9eede8311fd61))

## [0.3.6](https://github.com/arkwarden-io/arkwarden-packages/compare/core-v0.3.5...core-v0.3.6) (2026-12-28)


### Bug Fixes

* **ci:** count only lines a read returned, run only system programs, and publish only what two builds agree on ([#103](https://github.com/arkwarden-io/arkwarden-packages/issues/103)) ([ac10d43](https://github.com/arkwarden-io/arkwarden-packages/commit/ac10d4303d7b202eefa50069af42e3ee3db78d5fc666a425093f0fc0aceea60e))
* **core:** pass only the runner's own RUNNER_ variables to the agent's shell ([#107](https://github.com/arkwarden-io/arkwarden-packages/issues/107)) ([856baf1](https://github.com/arkwarden-io/arkwarden-packages/commit/856baf1aaa6b218a30c42083913aee86e024e4786f2d30d755fa524e1246682b))
* hide the Gradle user properties file and more credential variables from the agent ([#106](https://github.com/arkwarden-io/arkwarden-packages/issues/106)) ([d535b93](https://github.com/arkwarden-io/arkwarden-packages/commit/d535b93e2a3396344cb84867b02b6af995fc6dd1a2a6263c5452493c53f5847d))
* **sandbox:** protect language tool homes and package manager credentials under the runner home ([#105](https://github.com/arkwarden-io/arkwarden-packages/issues/105)) ([7524164](https://github.com/arkwarden-io/arkwarden-packages/commit/75241640ce38671b629c68492ebd6b0e74bd4a18328fccaa5d1971d7b6e6977f))

## [0.3.5](https://github.com/arkwarden-io/arkwarden-packages/compare/core-v0.3.4...core-v0.3.5) (2026-12-17)


### Features

* **crosswalk:** add a mapping subpath that labels a finding with the controls it evidences and scores Cyber Essentials ([#79](https://github.com/arkwarden-io/arkwarden-packages/issues/79)) ([e9f4fbc](https://github.com/arkwarden-io/arkwarden-packages/commit/e9f4fbc272686bbbccac0ba54a91f6137e5b484cededbe32fa60c9c2eb8619e3))

## [0.3.4](https://github.com/arkwarden-io/arkwarden-packages/compare/core-v0.3.3...core-v0.3.4) (2026-12-15)


### Features

* **core:** add Terraform plan redaction as @arkwarden/core/planRedact ([#67](https://github.com/arkwarden-io/arkwarden-packages/issues/67)) ([b93e488](https://github.com/arkwarden-io/arkwarden-packages/commit/b93e48869d03d631a0cdfd820ff7d10f82f733a55bad809d023007d03959d99d))

## [0.3.3](https://github.com/arkwarden-io/arkwarden-packages/compare/core-v0.3.2...core-v0.3.3) (2026-12-14)


### Bug Fixes

* **core:** fail closed in the secret registry and cover more credential pointers ([#61](https://github.com/arkwarden-io/arkwarden-packages/issues/61)) ([bbdea3e](https://github.com/arkwarden-io/arkwarden-packages/commit/bbdea3e70d9949c10f7de83119319cc6f7884fd9e37d038458fba39fc725075f))
* **policy-spec:** do not pass a self-test whose pattern could not be checked ([#64](https://github.com/arkwarden-io/arkwarden-packages/issues/64)) ([6ab52b0](https://github.com/arkwarden-io/arkwarden-packages/commit/6ab52b0d67b58a64a4aeb643e8924ac56b3a39e2e83ada8bbcff2e48fbc91b22))

## [0.3.2](https://github.com/arkwarden-io/arkwarden-packages/compare/core-v0.3.1...core-v0.3.2) (2026-12-14)


### Features

* **sandbox:** the namespace runner, seal and egress proxy ([#54](https://github.com/arkwarden-io/arkwarden-packages/issues/54)) ([c1c0935](https://github.com/arkwarden-io/arkwarden-packages/commit/c1c09356cdc8434b21ee5a133baff332e4f920bfbb8ccc39b4dd8692ad3a81d6))

## [0.3.1](https://github.com/arkwarden-io/arkwarden-packages/compare/core-v0.3.0...core-v0.3.1) (2026-12-12)


### Features

* **core:** pass the Azure Pipelines and GitLab CI job context through the restricted env ([#46](https://github.com/arkwarden-io/arkwarden-packages/issues/46)) ([ea7dc85](https://github.com/arkwarden-io/arkwarden-packages/commit/ea7dc85f38071717888722b98b1b1850448dec7582312160de90d5bc9e041132))

## [0.3.0](https://github.com/arkwarden-io/arkwarden-packages/compare/core-v0.2.3...core-v0.3.0) (2026-12-12)


### ⚠ BREAKING CHANGES

* **sandbox,attest:** real paths and safe I/O within the cwd, a required verifier pin, and process-group, proxy and secret-registry fixes ([#42](https://github.com/arkwarden-io/arkwarden-packages/issues/42))

### Features

* **sandbox,attest:** real paths and safe I/O within the cwd, a required verifier pin, and process-group, proxy and secret-registry fixes ([#42](https://github.com/arkwarden-io/arkwarden-packages/issues/42)) ([1a53647](https://github.com/arkwarden-io/arkwarden-packages/commit/1a536478fab6939f1b23aff7b9787011124c3163d55daf9e8645ba191ef6ec19))

## [0.2.3](https://github.com/arkwarden-io/arkwarden-packages/compare/core-v0.2.2...core-v0.2.3) (2026-12-11)


### Bug Fixes

* **release:** publish the tagged commit on recovery, run the cross-repo contract tests in CI, and align the licence to AGPL-3.0-only ([#38](https://github.com/arkwarden-io/arkwarden-packages/issues/38)) ([04e5c26](https://github.com/arkwarden-io/arkwarden-packages/commit/04e5c26880b87c8a81996087f34a29d6af3c2c6306ee9a80313400c719b99815))
* **sandbox:** kill SIGTERM-ignoring process groups, deny current credential files and runner command files, and keep credential pointers out of child env ([#39](https://github.com/arkwarden-io/arkwarden-packages/issues/39)) ([d67e5f6](https://github.com/arkwarden-io/arkwarden-packages/commit/d67e5f6a7a73ae4bf4077827d6ac361b866f815187b3fae7caef25c9e6fa2922))

## [0.2.2](https://github.com/arkwarden-io/arkwarden-packages/compare/core-v0.2.1...core-v0.2.2) (2026-12-06)


### Bug Fixes

* linear runner-command neutralising, remembered slow matches, Dependabot docs ([#28](https://github.com/arkwarden-io/arkwarden-packages/issues/28)) ([a1c33b4](https://github.com/arkwarden-io/arkwarden-packages/commit/a1c33b496888b85e67b55ecaf5df05f6866e6e660e07c5e236da2d80072ab967))

## [0.2.1](https://github.com/arkwarden-io/arkwarden-packages/compare/core-v0.2.0...core-v0.2.1) (2026-12-05)


### Bug Fixes

* **policy-spec:** cap matches cost per evaluation and escape manifest text in log lines ([#13](https://github.com/arkwarden-io/arkwarden-packages/issues/13)) ([5d4df98](https://github.com/arkwarden-io/arkwarden-packages/commit/5d4df98305fac6fc42e863f137df5be16386f232efeb0b9b0a26cf3413fea515))
* **sandbox:** pin host-side git config and defuse CI runner workflow commands in child output ([#15](https://github.com/arkwarden-io/arkwarden-packages/issues/15)) ([b66c181](https://github.com/arkwarden-io/arkwarden-packages/commit/b66c181f1e1f5f88265b32bb5a694adbacc4000acafb0b987590de6dfdc9455a))
* **sandbox:** switch core.gitProxy off through the environment, pin authenticated git, and defuse runner commands at every log sink ([#16](https://github.com/arkwarden-io/arkwarden-packages/issues/16)) ([ebdee22](https://github.com/arkwarden-io/arkwarden-packages/commit/ebdee222b391fb2c8884883ba98ae23c154f77a26f47597956aa66dcd5322e75))


### Documentation

* rewrite the package READMEs ([#8](https://github.com/arkwarden-io/arkwarden-packages/issues/8)) ([7c0431b](https://github.com/arkwarden-io/arkwarden-packages/commit/7c0431bc6bc9d338df08daf3764fd4d92b0c7512f6ca768053d839cf4b52e7f1))

## [0.2.0](https://github.com/arkwarden-io/arkwarden-packages/compare/core-v0.1.0...core-v0.2.0) (2026-12-04)


### ⚠ BREAKING CHANGES

* publish the packages to npm under @arkwarden ([#4](https://github.com/arkwarden-io/arkwarden-packages/issues/4))

### Features

* publish the packages to npm under [@arkwarden](https://github.com/arkwarden) ([#4](https://github.com/arkwarden-io/arkwarden-packages/issues/4)) ([e12157a](https://github.com/arkwarden-io/arkwarden-packages/commit/e12157a14f40c3abf4947eb9dee747bad66e4a2742c819fccdf9d5cfd2754410))


### Bug Fixes

* **docs:** tidy package documentation ([30525b3](https://github.com/arkwarden-io/arkwarden-packages/commit/30525b34e768bd50de64d4f5a34864b5d74abdf44a468c8c10744f13252854a9))

## [0.1.0](https://github.com/arkwarden-io/arkwarden-packages/compare/core-v0.2.2...core-v0.1.0) (2026-12-04)


### ⚠ BREAKING CHANGES

* rename Infraweaver to Arkwarden across the shared packages and contracts ([#88](https://github.com/arkwarden-io/arkwarden-packages/issues/88))
* attest verifyBytes returns false for any non-Ed25519 key; every package uses an explicit export map instead of "./*".

### Features

* add content-hash.json for evidence bundle canonicalisation and update README; remove deprecated attest/contentHash re-export ([90655dc](https://github.com/arkwarden-io/arkwarden-packages/commit/90655dc65dc3373c459fa99b219b752cea62c30a1ffb4e5d9016830aeca23089))
* add PR title validation workflow; update references to the Action repository ([80c8d81](https://github.com/arkwarden-io/arkwarden-packages/commit/80c8d81eb784ea1cf7fd06b706e42887bfb21350bbb9230b863409850303f566))
* add tests for normalizeEnv and nativeFsDenies; implement write gate source tests and enhance refusal message handling ([11f6376](https://github.com/arkwarden-io/arkwarden-packages/commit/11f6376d5474e81ccb91bcaef2a1402c3965c7b0348d241becbab971a9fa62e3))
* **attest:** deprecate contentHash re-export and update README; adjust dependencies ([7422fdd](https://github.com/arkwarden-io/arkwarden-packages/commit/7422fdde2bd13b284edc9aeeb1ce4dee0d01be6bc5f266e87c6bfa88c44003d6))
* **core:** add errorMessage helper, pinned by a shared fixture ([306b338](https://github.com/arkwarden-io/arkwarden-packages/commit/306b338d37de8f465a9d9e4daf35ecd5fef5d40d77d9f58ecb23706657f39538))
* **core:** enhance secret redaction by adding JSON-native key handling and expanding sensitive patterns ([c39c871](https://github.com/arkwarden-io/arkwarden-packages/commit/c39c871a455f66f711fa0aa70d15b3ac646f6f25ba18d2439b51205bb3a36796))
* **core:** implement contentHash module and associated tests for canonical serialization ([12876f8](https://github.com/arkwarden-io/arkwarden-packages/commit/12876f8f4dac87c498abd79411663779b2c2f8fd573b83094daafae0fd01e7b6))
* enhance CI/CD pipeline and package exports ([24913bb](https://github.com/arkwarden-io/arkwarden-packages/commit/24913bbfe7a92f2580ab077982f195d4baa84a46dafd436997c2c31d9ad3ab18))
* initial commit ([1c87d83](https://github.com/arkwarden-io/arkwarden-packages/commit/1c87d83ffc741432758858edc8ed6c7e4d6076a01b943261e69c3f1cfc1399cf))
* **models:** export the cache read note and describe all eight packages ([#40](https://github.com/arkwarden-io/arkwarden-packages/issues/40)) ([7528545](https://github.com/arkwarden-io/arkwarden-packages/commit/7528545913a5ef4c1e1fbda81e3092f9677f054139b0bf0ed849fcff6f4876dd))


### Bug Fixes

* **core:** bound the redaction regexes so hostile log text cannot make them quadratic ([#49](https://github.com/arkwarden-io/arkwarden-packages/issues/49)) ([7b6829a](https://github.com/arkwarden-io/arkwarden-packages/commit/7b6829a3baad8790039783d7889e4ad0a5afaad56065e055b179aa15052141d6))
* **core:** canonicalize values the way JSON.stringify does and bound their depth ([#59](https://github.com/arkwarden-io/arkwarden-packages/issues/59)) ([cff6dff](https://github.com/arkwarden-io/arkwarden-packages/commit/cff6dffde434b0c3c089162d319ed1c80d5ed6845b18e8748e17194dab1f484a))
* **core:** catch more URLs with a password and deny the runner command files in inherit mode ([#50](https://github.com/arkwarden-io/arkwarden-packages/issues/50)) ([54b6c86](https://github.com/arkwarden-io/arkwarden-packages/commit/54b6c86912c294cd1bc82a81849ce20c659de932f8c83e073f7915fe4703843f))
* **core:** mask private keys, JWTs and long key names of any length in redactSecrets ([#51](https://github.com/arkwarden-io/arkwarden-packages/issues/51)) ([77c5d24](https://github.com/arkwarden-io/arkwarden-packages/commit/77c5d248b68c279d72e6fa6232510523bf1183a3ad7d4a08162a479b26438fa6))
* **core:** pass the pinned packageManager integrity hash through to corepack ([#64](https://github.com/arkwarden-io/arkwarden-packages/issues/64)) ([251a845](https://github.com/arkwarden-io/arkwarden-packages/commit/251a845654a60a5dac53b5b28acc71613d055dea0b8d1701b4b71c771681013a))
* **core:** redact more secret shapes and replace overlapping secrets longest first ([#47](https://github.com/arkwarden-io/arkwarden-packages/issues/47)) ([5cd8a7f](https://github.com/arkwarden-io/arkwarden-packages/commit/5cd8a7f2adec5f5554a5a12faffcdf49a16d1d857579ffaa11becad5c14b8357))
* **core:** treat more names and URL-with-password values as secret, and stop passing the runner command files ([#48](https://github.com/arkwarden-io/arkwarden-packages/issues/48)) ([b247bee](https://github.com/arkwarden-io/arkwarden-packages/commit/b247beeab00b6ac642ea468850732d15e46cc3fdf219d9d0c4beaf09f36540ac))
* mask secrets in what sandbox and ci log or throw, and send stray console output through the logger ([#63](https://github.com/arkwarden-io/arkwarden-packages/issues/63)) ([b59e010](https://github.com/arkwarden-io/arkwarden-packages/commit/b59e01097dd174d69aa7a5d930e21da088182771e26662d34a70217c538c2be7))
* pass the shared git object store through filterEnv and move Haiku and Gemini Pro to the current models ([#73](https://github.com/arkwarden-io/arkwarden-packages/issues/73)) ([59f4d2b](https://github.com/arkwarden-io/arkwarden-packages/commit/59f4d2b53a5fb8540c24b3072255b726d80699ddf1d92702a657efa884aef75b))
* publish the packages under the [@arkwarden-io](https://github.com/arkwarden-io) scope, so their dependencies resolve by the new names ([#86](https://github.com/arkwarden-io/arkwarden-packages/issues/86)) ([9becdde](https://github.com/arkwarden-io/arkwarden-packages/commit/9becdde6f209e04020105b2b8d32f27365866c4283e2b063cbe0b73542011875))
* remove barrel exports from models, policy-spec, report-contract, and sandbox packages ([e0df6df](https://github.com/arkwarden-io/arkwarden-packages/commit/e0df6dfb58528b7623a7da17c98730d69b56597f13ffcff6f78f97f2e2d56b0e))
* remove deprecated contentHash entry from NOT_YET_ADOPTED list in adoption contract test ([ec00a80](https://github.com/arkwarden-io/arkwarden-packages/commit/ec00a80ca3c9584e35e49c6b0cc658def178f74892ea1d7e2ecd3b1344c44f52))
* review fixes and remaining tracker items ([#68](https://github.com/arkwarden-io/arkwarden-packages/issues/68)) ([3e44839](https://github.com/arkwarden-io/arkwarden-packages/commit/3e448399b4a867f610acae776505758e8f16d9eaf7af0fd556b44cd1111c8f2d))
* **sandbox:** deny git credential files at any depth, skip the adoption check without siblings ([#71](https://github.com/arkwarden-io/arkwarden-packages/issues/71)) ([49b41eb](https://github.com/arkwarden-io/arkwarden-packages/commit/49b41ebab63a1d3d2f84055c960f3c23683391203ad992880f13cb87b8009817))
* **sandbox:** settle a killed subprocess whose grandchild holds the pipe ([#77](https://github.com/arkwarden-io/arkwarden-packages/issues/77)) ([f1140be](https://github.com/arkwarden-io/arkwarden-packages/commit/f1140bee9de418d06c3c36e5726146f82c211e15076c758d5dae0008845c37b9))
* stop counting a bare read as a whole-file read, and tighten the retry, progress-comment, logger and verifier edges ([#54](https://github.com/arkwarden-io/arkwarden-packages/issues/54)) ([0983f3f](https://github.com/arkwarden-io/arkwarden-packages/commit/0983f3fb6670ec6ec237ac7f3af5e9d17e49a334b5d88fd197cd9744fe873b98))
* **tests:** remove sibling repo checks and streamline contract tests for errorMessage and glob-semantics ([12876f8](https://github.com/arkwarden-io/arkwarden-packages/commit/12876f8f4dac87c498abd79411663779b2c2f8fd573b83094daafae0fd01e7b6))


### Refactoring

* replace inline error handling with errorMessage utility across multiple files ([c9460f8](https://github.com/arkwarden-io/arkwarden-packages/commit/c9460f82577c448c680e8779417059c275500d3f66f34546900f491dd42b9c4a))
* update README and documentation for clarity on cross-repo dependencies ([12876f8](https://github.com/arkwarden-io/arkwarden-packages/commit/12876f8f4dac87c498abd79411663779b2c2f8fd573b83094daafae0fd01e7b6))
* update README files to reflect module exports and extraction status; clean up subprocess signal handling ([653696a](https://github.com/arkwarden-io/arkwarden-packages/commit/653696a001763b198ea79672868276a3620b202ee7ee0e4d6ac081f3e8834e58))


### Documentation

* license all eight packages under AGPL-3.0-or-later ([#79](https://github.com/arkwarden-io/arkwarden-packages/issues/79)) ([4a92abe](https://github.com/arkwarden-io/arkwarden-packages/commit/4a92abedc0c071e68f96cb69d7f604104be54f212659981ffc0ddbdef63c6650))
* list each package's own breaking changes in its changelog ([#78](https://github.com/arkwarden-io/arkwarden-packages/issues/78)) ([51dd8e9](https://github.com/arkwarden-io/arkwarden-packages/commit/51dd8e97986dfe77491743ba39f9e914ae663bf09704ffff3d2a6cb90954b59c))


### Chores

* rename Infraweaver to Arkwarden across the shared packages and contracts ([#88](https://github.com/arkwarden-io/arkwarden-packages/issues/88)) ([61c8969](https://github.com/arkwarden-io/arkwarden-packages/commit/61c89699f82d0b13bda5678685de1ded5a0c12d71028544140ba8e43ea5059b1))

## Changelog
