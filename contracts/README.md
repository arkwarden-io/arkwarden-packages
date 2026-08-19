# Cross-project contract fixtures

`glob-semantics.json` pins the path-glob dialect of `packages/sandbox/src/glob.ts`
against the Cloud UI's deliberate mirror of it (`infraweaver-ui`
`src/features/app/suppression-match.ts` — a mirror, not a dependency; the UI's
`contracts/README.md` carries the full rationale).

The file is committed in BOTH repos and each side's test reads its OWN copy, so
the guard runs in every isolated CI. When the sibling repo is checked out, each
test also byte-compares the two copies and fails on divergence.

| Side | Test |
|------|------|
| This repo | `packages/sandbox/src/glob.contract.test.ts` |
| Cloud mirror | `infraweaver-ui/tests/glob-semantics.test.ts` |

Hand-authored SPECIFICATION — never regenerated. Change the dialect only in
lockstep with the UI mirror, adding a case in the same change.
