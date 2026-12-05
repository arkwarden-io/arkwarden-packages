# Security Policy

The `@arkwarden/*` packages are published to npm and are used inside CI runs and
agent tooling, where they handle secrets, supervise processes, confine file
access and sign evidence. We take vulnerability reports seriously. These
packages are covered by the same policy, the same contact and the same
timelines as the ArkWarden Refactor.

## Reporting a vulnerability

**Do not open a public issue for security vulnerabilities.**

Report privately via GitHub's [private vulnerability reporting](https://github.com/arkwarden-io/arkwarden-packages/security/advisories/new)
(Security → Report a vulnerability). Please say which package the report
concerns (for example `@arkwarden/sandbox`) and give the affected version.

Please include:

- A description of the issue and its impact.
- Steps to reproduce (a minimal script or test is ideal).
- Any logs or proof-of-concept (redact secrets).

## What to expect

Acknowledgement within 3 working days, triage within 10 working days, a
coordinated disclosure timeline agreed with you, and severity-keyed remediation
targets. The full policy, including the **safe-harbour terms for good-faith
research**, is the ArkWarden Refactor's
[`SECURITY.md`](https://github.com/arkwarden-io/arkwarden-refactor/blob/main/SECURITY.md),
which governs these packages too.

## Scope

In scope: the code published from `packages/`, in particular the guardrail
boundary in `@arkwarden/sandbox` (path confinement, the glob matcher, the write
gate, subprocess supervision), secret redaction and environment filtering in
`@arkwarden/core`, token-safe git authentication in `@arkwarden/ci`, and
signing and verification in `@arkwarden/attest`. Also in scope: the release
workflow that publishes the packages.

Out of scope: vulnerabilities in third-party dependencies, npm, or the
consuming product. Report those upstream, though we want a heads-up if our use
amplifies them.

## Supported versions

Security fixes target the latest published version of each package. There are no
release branches and no backports. While a package is below 1.0.0, a minor
release may contain breaking changes; the changelog of each package lists them.
Support period and update availability match the ArkWarden Refactor, per its
[`SECURITY.md`](https://github.com/arkwarden-io/arkwarden-refactor/blob/main/SECURITY.md).
