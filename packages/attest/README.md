<!-- markdownlint-disable MD013 MD060 -->

# `@arkwarden/attest`

Signing, toolchain integrity, and the offline verifier core.

## What's here

| Module | Exports |
|---|---|
| `signing` | `loadSigningKey`, `signBytes`, `verifyBytes`, `publicKeyFingerprint`, `signatureMetadata`, `SIGNATURE_ALGORITHM`, `SigningKey`, `SignatureMetadata` |
| `keyless` | `buildInTotoStatement`, `keylessSignStatement`, `keylessSigningEnabled`, `keylessSigningPossible`, `keylessBundlePath`, `InTotoStatement` |
| `keylessOidc` | `setOidcTokenFetcher`, `keylessOidcAvailable`, `fetchSigstoreOidcToken`, `SIGSTORE_OIDC_AUDIENCE`, `OidcTokenFetcher` |
| `toolchainIntegrity` | `createToolchainIntegrity`, `parseToolVersion`, `compromisedRelease`, `compromisedToolMessage`, `CompromisedRelease`, `ToolVersionProbe` |
| `verifyEvidence` | `runVerifyEvidenceCli` |
| `eidas` | `EidasSealLevel`, `EidasSeal`, `eidasSealFor`, `grantsEuPresumption` |
| `envelope` | `EvidenceProvenance`, `EvidenceSubject`, `EvidenceEnvelope`, `EvidenceSuppressionRecord`, `EvidenceSuppressionSummary`, `SuppressionWaiver`, `buildSuppressionSummary` |

`contentHash` used to live here and now lives in
[`@arkwarden/core/contentHash`](../core/README.md). It is a canonicaliser whose only import is
`node:crypto`, and behind this package it forced the four `@sigstore/*` packages into every
consumer that only wanted to stamp a bundle. `signing.verifyBytes` covers the DETACHED case
(signature over an artefact's exact bytes, no canonicalisation needed); the EMBEDDED case, where
signer and verifier reach the hashed bytes by different routes, is `core`'s.

There is no `attest/contentHash` subpath; import from `@arkwarden/core/contentHash`.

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

| Was, in `arkwarden-refactor` | Is now |
|---|---|
| `SIGNING_KEY_ENV` read inside `loadSigningKey` | `loadSigningKey(raw, { envName })` — the module never touches `process.env` |
| `KEYLESS_SIGNING_ENV` | `keylessSigningEnabled(env, envName)` |
| `ARKWARDEN_ATTESTATION_PREDICATE_TYPE` as a default | `predicateType` is a required argument |
| `PRODUCT_NAME` / `EVIDENCE_FILE` in verifier + gate text | `productName`, `exampleArtifact` params |

```ts
import { setOidcTokenFetcher } from "@arkwarden/attest/keylessOidc";
import { loadSigningKey } from "@arkwarden/attest/signing";
import { createToolchainIntegrity } from "@arkwarden/attest/toolchainIntegrity";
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
suffix, so `@arkwarden/core`'s `isSensitiveEnvName` redacts it from logs and strips it from
every subprocess env.

The toolchain gate's probe cache is now **per instance** rather than module-global, so two gates
with different denylists cannot poison each other's cache.

## The evidence envelope

`envelope` holds the generic half of the evidence bundle: `EvidenceProvenance`,
`EvidenceSubject`, the suppression record and summary types, and `buildSuppressionSummary`. What
a bundle's statements say is the host's: this package stays out of that product-specific payload.

## Licensing note

This package is licensed under AGPL-3.0-or-later, like the rest of the workspace; a commercial licence is
available from [contact@arkwarden.io](mailto:contact@arkwarden.io). `runVerifyEvidenceCli` is the
verifier core a host wraps in its own command, which is why it takes `prog`, `command`,
`productName` and `exampleArtifact` as parameters and hard-codes none of them. An attestation only
the vendor can verify is worthless to an auditor.
