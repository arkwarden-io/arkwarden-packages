# Cross-project contract fixtures

`glob-semantics.json` pins the path-glob dialect of `packages/sandbox/src/glob.ts`.

The Cloud UI used to MIRROR that dialect. It does not any more: `infraweaver-ui`
`src/features/app/suppression-match.ts` imports `isPathAllowed` from
`@infraweaver-io/sandbox/glob`, so there is one implementation. The fixture is
still committed in both repos and each side reads its OWN copy, but the two sides
now have different jobs — this one is the package's regression set, the UI's is a
consumer asserting the INSTALLED build still behaves the way it depends on.

| Side      | Test                                          |
|-----------|-----------------------------------------------|
| This repo | `packages/sandbox/src/glob.contract.test.ts`  |
| Cloud     | `infraweaver-ui/tests/glob-semantics.test.ts` |

This side asserts the shipped compiler. The UI side asserts the installed package
through `matchOrgPolicy`, and byte-compares the two fixture copies. That
comparison lives on the UI side only — two copies of one fixture need one guard,
and a second copy of it here just meant editing two tests to add a case.

Hand-authored SPECIFICATION — never regenerated. Change the dialect only in
lockstep with the UI's copy, adding a case in the same change.

`error-message.json` works the same way for `packages/core/src/errors.ts` and
`infraweaver-ui/tests/errors.test.ts`.

Both files' own `$comment`/`purpose` strings describe this arrangement, and both
were corrected on 2026-08-29 — they had outlived the mirror they described. Note
what that cost: the UI byte-compares its copies against this repo's, so a prose
fix in one repo is a red suite in the other until the sibling edit lands. Any
edit to a `$comment` here is a two-repo change, exactly like an edit to the cases.

## `content-hash.json`

Pins the evidence bundle's `content_hash` canonicalisation from both sides of a **deliberate
fork**: `packages/core/src/contentHash.ts` (the Cloud signer's route) and
`infraweaver-mcp/src/evidence/verify.ts` (the offline verifier, which publishes publicly to npm
and cannot depend on this package). Drift makes every genuine bundle fail to verify.

| Side | Test |
|------|------|
| This repo | `packages/core/src/contentHash.contract.test.ts` |
| MCP server | `infraweaver-mcp/test/content-hash-contract.test.ts` |

Both reduce the fixture `bundle` (minus `content_hash` + `signature`) to exactly `canonical`
and digest it to exactly `content_hash`; both byte-compare the sibling's copy when it is checked
out. **This side is authoritative** — regenerate the fixture from `canonicalize` /
`contentHash` here and reconcile the verifier to it, never the reverse.
