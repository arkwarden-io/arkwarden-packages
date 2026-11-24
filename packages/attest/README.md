<!-- markdownlint-disable MD013 MD060 -->

# `@infraweaver-io/attest`

Signing, toolchain integrity, and the offline verifier core.

## What's here now

| Module | Exports |
|---|---|
| `signing` | `loadSigningKey`, `signBytes`, `verifyBytes`, `publicKeyFingerprint`, `signatureMetadata`, `SIGNATURE_ALGORITHM`, `SigningKey`, `SignatureMetadata` |
| `keyless` | `buildInTotoStatement`, `keylessSignStatement`, `keylessSigningEnabled`, `keylessSigningPossible`, `keylessBundlePath`, `InTotoStatement` |
| `keylessOidc` | `setOidcTokenFetcher`, `keylessOidcAvailable`, `fetchSigstoreOidcToken`, `SIGSTORE_OIDC_AUDIENCE`, `OidcTokenFetcher` |
| `toolchainIntegrity` | `createToolchainIntegrity`, `parseToolVersion`, `compromisedRelease`, `compromisedToolMessage`, `CompromisedRelease`, `ToolVersionProbe` |
| `verifyEvidence` | `runVerifyEvidenceCli` |
| `eidas` | `EidasSealLevel`, `EidasSeal`, `eidasSealFor`, `grantsEuPresumption` |
| `envelope` | `EvidenceProvenance`, `EvidenceSubject`, `EvidenceEnvelope`, `EvidenceSuppressionRecord`, `EvidenceSuppressionSummary`, `SuppressionWaiver`, `buildSuppressionSummary` |

`signing.ts` and `keyless.ts` lived under `mcp/terraform/` in the action for historical reasons
only — they sign bytes and know nothing about Terraform. Moving them here corrects the location as
much as it shares the code.

`contentHash` used to live here and now lives in
[`@infraweaver-io/core/contentHash`](../core/README.md). It is a canonicaliser whose only import is
`node:crypto`, and behind this package it forced the four `@sigstore/*` packages into every
consumer that only wanted to stamp a bundle. `signing.verifyBytes` covers the DETACHED case
(signature over an artefact's exact bytes, no canonicalisation needed); the EMBEDDED case, where
signer and verifier reach the hashed bytes by different routes, is `core`'s.

`attest/contentHash` is **gone** (2026-09-02). It stayed as a deprecated re-export of `core`'s
until no consumer imported the old subpath — `packages/core/src/adoption.contract.test.ts` is what
checks that across the sibling checkouts, and it is what failed the moment the last importer moved.
Removing a published subpath is breaking for anyone still on it, but the commit that dropped it
carried no `BREAKING CHANGE` footer, so it shipped as a patch: **attest 0.1.5** is the first
version without the subpath. No known consumer imported it by then. Import from
`@infraweaver-io/core/contentHash`.

## The two evidence tiers

**Ed25519 detached signature** proves "signed by whoever holds the key", and needs that key
distributed to verifiers. **Sigstore keyless** signs with the workflow's ephemeral CI OIDC
identity: Fulcio issues a short-lived cert bound to this repo/workflow/run and Rekor records the
event, so a verifier checks the CERTIFICATE IDENTITY rather than a pinned fingerprint. That turns
a key-distribution problem into an identity check.

Keyless is opt-in and best-effort by design — it makes live Fulcio + Rekor calls, so a transient
Rekor outage must never block emitting evidence. Log the failure and emit the deterministic bundle
plus the optional `.sig`.

**Keyless signing publishes the signer's identity.** This package uses the PUBLIC Sigstore
instance. The certificate carries the repository, workflow and run identity from the OIDC token,
and the Rekor entry that records it goes into a public transparency log, from which it can never
be removed. That holds for a private repository too. Turn keyless on only where that is acceptable;
the Ed25519 detached signature does not leave the machine.

## Four brand constants became parameters

| Was, in `infraweaver-action` | Is now |
|---|---|
| `SIGNING_KEY_ENV` read inside `loadSigningKey` | `loadSigningKey(raw, { envName })` — the module never touches `process.env` |
| `KEYLESS_SIGNING_ENV` | `keylessSigningEnabled(env, envName)` |
| `INFRAWEAVER_ATTESTATION_PREDICATE_TYPE` as a default | `predicateType` is a required argument |
| `PRODUCT_NAME` / `EVIDENCE_FILE` in verifier + gate text | `productName`, `exampleArtifact` params |

```ts
import { setOidcTokenFetcher } from "@infraweaver-io/attest/keylessOidc";
import { loadSigningKey } from "@infraweaver-io/attest/signing";
import { createToolchainIntegrity } from "@infraweaver-io/attest/toolchainIntegrity";
import { EVIDENCE_FILE, PRODUCT_NAME } from "#app/brand";

const key = loadSigningKey(process.env[SIGNING_KEY_ENV], { envName: SIGNING_KEY_ENV });

// the identity provider stays entirely on the host's side of the boundary
setOidcTokenFetcher((audience) => fetchOidcIdToken(readOidcCreds()!, audience));

// the denylist is per-product DATA; only the probe/assert/cache machinery is shared
const integrity = createToolchainIntegrity({
  probe: run,
  table: COMPROMISED_RELEASES,
  productName: PRODUCT_NAME,
});
```

Whatever env-var name a host picks for the signing key should keep a `_KEY`/`_SECRET`/`_TOKEN`
suffix, so `@infraweaver-io/core`'s `isSensitiveEnvName` redacts it from logs and strips it from
every subprocess env.

The toolchain gate's probe cache is now **per instance** rather than module-global, so two gates
with different denylists cannot poison each other's cache.

## Step 7 status — the envelope's generic half EXTRACTED (`envelope`, above)

`mcp/terraform/evidence.ts` did **not** move wholesale, on the cut line drawn up front — the
generic column below landed here, the product column stays in the action:

| Moves here | Stays in the product |
|---|---|
| `EvidenceBundle` · `EvidenceSubject` · `EvidenceProvenance` | `EvidenceControlStatement` · `EvidenceRefactorStatement` · `EvidenceCostStatement` |
| `EvidenceSuppressionRecord` · `EvidenceSuppressionSummary` · `buildSuppressionSummary` | `buildRefactorStatement` · `buildCostStatement` |
| `buildEvidenceBundle` *(statement payload becomes pluggable)* | crosswalk digest binding · the emit-evidence MCP wrapper |
| the `EVIDENCE_SCHEMA` versioning pattern | |

**This one is bounded by a version, not a calendar.** The schema constant is
`"infraweaver-evidence/v0.9"` — pre-1.0. Generalising the envelope now costs a version bump;
after 1.0 it costs a migration. Do it before 1.0 or don't do it.

## Licensing note

This package is licensed under AGPL-3.0-or-later, like the rest of the workspace; a commercial licence is
available from [contact@infraweaver.io](mailto:contact@infraweaver.io). The **published MIT verifier** is a
separate product package that wraps `runVerifyEvidenceCli` and ships under its own name — which is
why the verifier core takes `prog`, `command`, `productName` and `exampleArtifact` as parameters
and hard-codes none of them. An attestation only the vendor can verify is worthless to an auditor.

## Breaking changes in the next release

These changes were committed as `fix` or `feat` and break callers; they ship together in the next release of `@infraweaver-io/attest`.

- `verifyBytes` returns `false` for any key that is not Ed25519. RSA and ECDSA public keys that verified before now fail; re-sign with an Ed25519 key.
