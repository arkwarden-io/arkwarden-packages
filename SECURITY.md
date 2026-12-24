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

- **Acknowledgement** within 3 working days.
- **Triage and initial assessment** within 10 working days of the report.
- **Coordinated disclosure**: a fix in a new release and a GitHub security advisory, with a CVE where one
  applies, on a timeline agreed with you. Reporters are credited unless they ask not to be.

Once triaged, we aim to ship a fix within:

| Severity | Target |
| --- | --- |
| Critical: actively exploited, or exploitable without authentication | 7 days |
| High | 30 days |
| Medium | 90 days |
| Low | the next scheduled release |

These are targets from triage, not guarantees; if we are going to miss one, we tell you rather than let the
date pass quietly.

How a security fix is released without waiting for the normal cadence is in
[EMERGENCY-RELEASE.md](EMERGENCY-RELEASE.md).

The full policy is ArkWarden Refactor's [`SECURITY.md`](https://github.com/arkwarden-io/arkwarden-refactor/blob/main/SECURITY.md), which governs these packages too.

## Safe harbour

If you make a good-faith effort to follow this policy while researching a vulnerability, we will not
pursue or support legal action against you, and we will work with you to understand and resolve the issue
quickly. Good faith means: only test against your own repositories and files, do not access, modify or
retain data that is not yours, give us reasonable time to fix before public disclosure, and stop as soon
as you have enough to write the report. If you are unsure whether something is in bounds, ask first at
<security@arkwarden.io>. Asking is always in bounds.

This is not a bug-bounty programme; we pay no monetary rewards.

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
