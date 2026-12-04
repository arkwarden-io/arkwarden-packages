# @arkwarden/attest

Primitives for signing and verifying compliance evidence: detached Ed25519 signatures, Sigstore keyless signing, a gate that refuses known-compromised tools, a standard evidence envelope and an offline verifier.

## Install

```sh
npm install @arkwarden/attest
```

Requires Node.js 24 or later. The package is ESM only and ships its own TypeScript declarations. It depends on `@arkwarden/core` and on the Sigstore `bundle` and `sign` packages.

## Entry points

There is no root import. Import each module by its subpath, for example `@arkwarden/attest/signing`.

| Subpath | Provides |
| --- | --- |
| `@arkwarden/attest/signing` | Loading an Ed25519 key, signing bytes, verifying a detached signature and describing the key in metadata. |
| `@arkwarden/attest/keyless` | Sigstore keyless signing of an in-toto statement using a CI identity. |
| `@arkwarden/attest/keylessOidc` | The seam through which a host supplies OIDC identity tokens to keyless signing. |
| `@arkwarden/attest/toolchainIntegrity` | A gate that refuses to run a tool whose installed version is on a denylist. |
| `@arkwarden/attest/envelope` | Types for the frame around an evidence bundle, and the suppression summary. |
| `@arkwarden/attest/eidas` | A machine-readable declaration of what a signature does and does not legally assert. |
| `@arkwarden/attest/verifyEvidence` | The command-line core of an offline verifier for a signed artefact. |

## Usage

Sign the exact bytes of an artefact and verify them elsewhere:

```ts
import { generateKeyPairSync } from "node:crypto";
import {
  loadSigningKey,
  signBytes,
  signatureMetadata,
  verifyBytes,
} from "@arkwarden/attest/signing";

// The key is a base64-encoded PKCS#8 PEM. Here we generate one; normally you read it
// from a secret and pass the variable's name so errors can name it.
const { privateKey } = generateKeyPairSync("ed25519");
const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const key = loadSigningKey(Buffer.from(pem).toString("base64"), { envName: "MY_SIGNING_KEY" });
if (key === null) throw new Error("no signing key configured");

const bytes = JSON.stringify({ schema: "example/v1", findings: [] });
const signature = signBytes(bytes, key);

console.log(verifyBytes(bytes, signature, key.publicKeyPem)); // true
console.log(signatureMetadata(key, "evidence.json.sig").fingerprint_sha256);
```

Refuse to run a tool with a known-bad version, and describe the signature level honestly:

```ts
import { eidasSealFor } from "@arkwarden/attest/eidas";
import { createToolchainIntegrity } from "@arkwarden/attest/toolchainIntegrity";
import { spawnSync } from "node:child_process";

const gate = createToolchainIntegrity({
  productName: "Example",
  table: [
    {
      tool: "scanner",
      versions: ["1.2.3"],
      advisory: "EXAMPLE-ADVISORY-1",
      guidance: "Upgrade to a patched release.",
    },
  ],
  probe: (tool, args, cwd) => {
    const result = spawnSync(tool, args, { cwd, encoding: "utf8" });
    return {
      stdout: result.stdout ?? "",
      stderr: result.stderr ?? "",
      missing: result.error !== undefined,
    };
  },
});

gate.assertToolchainIntegrity("scanner", process.cwd()); // throws for a listed version
console.log(gate.probedToolVersions());
console.log(eidasSealFor(null).level); // "none"
```

## API reference

`signing`

- `loadSigningKey(raw, { envName? })` parses a base64-encoded PKCS#8 Ed25519 PEM into a `SigningKey`. It returns `null` for an absent or blank value and throws for a malformed one.
- `signBytes(bytes, key)` returns a base64 detached signature.
- `verifyBytes(bytes, signatureB64, publicKeyPem)` returns a boolean and never throws.
- `publicKeyFingerprint(publicKeyPem)` returns the SHA-256 hex fingerprint of the public key.
- `signatureMetadata(key, sigFile)` builds the block an artefact embeds to describe its signature.
- `SIGNATURE_ALGORITHM` and `DEFAULT_KEY_LABEL` are constants.

`keyless`

- `keylessSigningEnabled(env, envName)` and `keylessSigningPossible(env, envName)` check the opt-in variable and whether an identity is available.
- `buildInTotoStatement({ subjectName, artifactBytes, predicate, predicateType })` builds an in-toto v1 statement for an artefact's SHA-256.
- `keylessSignStatement(statement)` signs it through Fulcio and records it in Rekor, returning a Sigstore bundle.
- `keylessBundlePath(artifactPath)` returns the sibling `.sigstore.json` path.

`keylessOidc`

- `setOidcTokenFetcher(fetcher)` installs a function that returns an OIDC token for an audience. Pass `undefined` to disable keyless signing.
- `keylessOidcAvailable()` reports whether a fetcher is installed.
- `fetchSigstoreOidcToken()` fetches a token with the `sigstore` audience.
- `SIGSTORE_OIDC_AUDIENCE` is that audience.

`toolchainIntegrity`

- `createToolchainIntegrity({ probe, table, productName })` returns a gate with `detectToolVersion`, `assertToolchainIntegrity`, `probedToolVersions` and `resetToolVersionCache`.
- `parseToolVersion(output)` extracts the first `x.y.z` from a tool's `--version` output.
- `compromisedRelease(tool, version, table)` looks a tool and version up in a denylist.
- `compromisedToolMessage(release, version, productName)` builds the failure text.

`envelope`

- `EvidenceEnvelope`, `EvidenceProvenance`, `EvidenceSubject`, `EvidenceSuppressionRecord` and `EvidenceSuppressionSummary` describe the shared frame.
- `buildSuppressionSummary(waivers)` summarises accepted findings. It always returns a summary, including for none.

`eidas`

- `eidasSealFor(signature, { keyLabel? })` declares the seal level and what it does and does not assert.
- `grantsEuPresumption(level)` is true only for `"qualified"`.

`verifyEvidence`

- `runVerifyEvidenceCli({ args, prog, productName, exampleArtifact, command?, showHelp? })` runs the verifier: `<bundle> <sig> <pubkey> [--fingerprint <sha256>] [--allow-embedded-key]`.

## Notes

- Signatures cover the exact bytes you pass, so produce deterministic output and sign the file as written. Use `contentHash` from `@arkwarden/core/contentHash` when the hash must cover an object rather than a file.
- This package never reads the environment. You read the key and the variable name and pass both in.
- An unsigned artefact should say so. Record `signature: null` rather than omitting the field, and let `eidasSealFor(null)` describe it.
- A bare Ed25519 signature is at most a simple electronic seal. `eidasSealFor` returns `"none"` or `"simple"` and never claims an advanced or qualified seal or any legal presumption.
- `buildSuppressionSummary` is meant to be included even when empty, so a clean result can be told apart from a bundle that did not record suppressions.
- Keyless signing makes network calls to Fulcio and Rekor and throws on any failure. Treat it as best effort: log the error and carry on emitting the artefact.
- `assertToolchainIntegrity` throws for a listed version. It does nothing for a missing tool or an unrecognisable version. An empty denylist turns the gate off.
- The verifier refuses a public key that is embedded in the bundle itself, since anyone could have re-signed the bundle. Supply a trusted key, ideally with `--fingerprint`, or pass `--allow-embedded-key` to check integrity only. It prints its result and calls `process.exit(1)` on failure.
- The OIDC fetcher is process-wide state.

## Versioning

This package follows semantic versioning. While the version is below 1.0.0, a minor release may contain breaking changes, so use a tilde range or an exact version if you need stability.

## Licence

AGPL-3.0-or-later. See [LICENSE](./LICENSE).
