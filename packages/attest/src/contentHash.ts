/**
 * DEPRECATED re-export. The implementation is `@infraweaver-io/core/contentHash`.
 *
 * WHY THE MOVE. This is a ~40-line canonicaliser whose only import is
 * `node:crypto`. Sitting behind `@infraweaver-io/attest` it dragged the four
 * `@sigstore/*` packages into every consumer that only wanted to stamp a bundle
 * — including the Cloud's Next app, which signs bundles but never runs a signing
 * ceremony in that process. A serialisation rule should not make its callers
 * install a signer, so it moved to `core`.
 *
 * WHY THIS FILE STILL EXISTS. `infraweaver-ui` imports
 * `@infraweaver-io/attest/contentHash` (`src/features/api/evidence.ts`,
 * `src/features/api/assessor-package.ts`), and consumers pin `^0.1.x`. Nothing
 * here is released as a breaking change, so every release is a PATCH and every
 * consumer auto-adopts it on its next install. Deleting the subpath in that
 * situation is not a migration, it is an outage on someone else's schedule.
 *
 * This file is a pure re-export — no second implementation, no second set of
 * canonicalisation rules to drift. `core` remains the one definition.
 *
 * MIGRATING. Import from `@infraweaver-io/core/contentHash` instead. `core` is a
 * direct dependency of this package, so a consumer already resolves it; adding
 * it to the consumer's own manifest and flipping the specifier is the whole
 * change, and it drops the `@sigstore/*` tree from that consumer's install.
 *
 * DELETING. This file may go the next time an actually breaking release is cut,
 * once no consumer imports the subpath. `packages/core/src/adoption.contract.test.ts`
 * reports who still does.
 */

export {
  canonicalDigest,
  canonicalize,
  contentHash,
  withContentHash,
} from "@infraweaver-io/core/contentHash";
