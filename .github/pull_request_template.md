<!--
Thanks for contributing to the Arkwarden packages! Please keep the diff minimal
and scoped to one concern. See CONTRIBUTING.md for the full guide.
-->

## What & why

<!-- What does this change do, and why? Name the package(s) touched. Link any related issue: "Fixes #123". -->

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor / tech debt
- [ ] Documentation
- [ ] CI / tooling

## Checklist

- [ ] Title follows [Conventional Commits](https://www.conventionalcommits.org/) with the package name as the scope (e.g. `fix(sandbox): ...`). The release versions are derived from it.
- [ ] `pnpm lint:ci`, `pnpm typecheck`, `pnpm test:run` and `pnpm build` pass.
- [ ] New behaviour has a test, and no test was weakened or deleted to go green.
- [ ] For changes to `sandbox`, `attest`, `ci` git authentication or secret handling, I considered the adversarial case.
- [ ] I did not edit a `version`, a `CHANGELOG.md` or `.release-please-manifest.json` by hand.
- [ ] I have read and signed the [CLA](../CLA.md) (the CLA Assistant check will prompt on first PR).
