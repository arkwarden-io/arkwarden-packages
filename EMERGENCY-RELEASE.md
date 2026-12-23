# Emergency release

How a security fix ships from this repository without waiting for the normal release cadence. Response targets and
how to report a vulnerability are in [SECURITY.md](SECURITY.md).

1. **Keep it private.** Open a draft security advisory for the report in this repository (**Security → Advisories →
   New draft security advisory**), and request a CVE from it if one applies. Prepare the fix in the advisory's
   temporary private fork. Actions don't run there, so run the tests locally.
2. **Fix PR.** When the fix is ready, open it against `main` as a `fix:` commit (never `fix!:`, which the
   title check refuses; if it changes behaviour users rely on, say in the pull request what they must change). release-please makes the next release of each affected package a patch release. Every required check runs, as on any pull request; none is skipped. Merge it as soon as
   they pass, to keep the window between the public fix and the release short.
3. **Dependency cooldowns don't hold a fix back.** The cooldowns in `.github/dependabot.yml` delay only
   Dependabot's version updates. Dependabot security updates ignore them, and the fix PR can bump any
   dependency by hand.
4. **An upstream fix less than 24 hours old.** pnpm refuses to install a version younger than 24 hours
   (`minimumReleaseAge`). If the fix needs one, add that exact version (`name@x.y.z`, never a range or a bare
   name) to `minimumReleaseAgeExclude` in `pnpm-workspace.yaml`, with a comment saying why, and remove the entry
   in the next change once the version is a day old.
5. **Release.** Merge the release pull request release-please opens. `release.yml` then resolves the tagged
   commit, packs the released packages and publishes them to npm through trusted publishing with provenance
   (job `publish`, environment `npm`).
   Then bump the fixed version in each consumer (`arkwarden-refactor`, `arkwarden-cloud`, `arkwarden-diagram`) and
   release those through their own `EMERGENCY-RELEASE.md`: a consumer takes the fix only once it is bumped.
6. **Check what shipped.** npm shows provenance for each new version, and `npm audit signatures` passes on an
   install of them.
7. **Publish the advisory.** Publish the draft advisory, naming the fixed version. Published advisories reach
   the GitHub Advisory Database, which drives Dependabot alerts for everyone who depends on the affected `@arkwarden/*` packages.
8. **Tell users who pin.** Projects with a lockfile keep the vulnerable version until they update it. The advisory names the fixed versions and the update to run.
