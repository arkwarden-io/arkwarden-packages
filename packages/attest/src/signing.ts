/**
 * Detached Ed25519 signing for compliance artefacts — the "signed evidence" story.
 *
 * Design constraints, in order:
 *   - **Sign the exact bytes written to disk.** Builders are expected to be
 *     deterministic (same inputs ⇒ same bytes), so no JSON canonicaliser is
 *     needed — the detached `.sig` covers the file verbatim.
 *   - **`node:crypto` only** (`sign`/`verify` with a `null` digest — Ed25519 is
 *     a pure signature scheme); no new dependency.
 *   - **Honest when unsigned.** The private key is supplied by the caller as a
 *     base64-encoded PKCS#8 PEM. Absent ⇒ the artefact records an explicit
 *     `"signature": null` — never a fake or self-referential signature. A key
 *     that is PRESENT but malformed throws: a mis-configured signer must fail
 *     loudly, not silently emit unsigned.
 *
 * THIS MODULE NEVER READS THE ENVIRONMENT. The action's copy defaulted its
 * argument to `process.env.INFRAWEAVER_SIGNING_KEY` and named that variable in
 * every error message. A shared package cannot own another product's env-var
 * name, so the caller reads the env and passes both the value and the name:
 *
 * ```ts
 * loadSigningKey(process.env[SIGNING_KEY_ENV], { envName: SIGNING_KEY_ENV })
 * ```
 *
 * Whatever name is passed should carry a `_KEY`/`_SECRET`/`_TOKEN` suffix so
 * `@infraweaver-io/core`'s `isSensitiveEnvName` redacts it from logs and strips
 * it from every subprocess env.
 */
import {
  createHash,
  createPrivateKey,
  createPublicKey,
  sign as cryptoSign,
  verify as cryptoVerify,
  type KeyObject,
} from "node:crypto";
import { errorMessage } from "@infraweaver-io/core/errors";

export const SIGNATURE_ALGORITHM = "Ed25519" as const;

/** Fallback name used in error messages when the caller did not supply one. */
export const DEFAULT_KEY_LABEL = "the signing key";

export interface SigningKey {
  privateKey: KeyObject;
  /** the public half, SPKI PEM — embedded in artefact metadata so a consumer
   * can verify without any other channel. */
  publicKeyPem: string;
  /** sha256 of the SPKI DER, hex — the short handle a PR body / log names. */
  fingerprint: string;
}

/** metadata embedded in a signed artefact (never the signature itself — the
 * signature covers these bytes, so it must live in the detached `.sig`). */
export interface SignatureMetadata {
  algorithm: typeof SIGNATURE_ALGORITHM;
  public_key: string;
  fingerprint_sha256: string;
  /** sibling file carrying the base64 detached signature. */
  detached_signature: string;
}

/**
 * Load the signing key from a base64-encoded PKCS#8 PEM (Ed25519).
 *
 * Returns null when the value is absent/blank (the honest-unsigned path); throws
 * when a value is present but not a valid Ed25519 PKCS#8 PEM — a configured
 * signer that can't sign is an operator error, never a silent downgrade.
 *
 * `envName` only affects the error text: pass the env-var name the value came
 * from so the operator is told exactly which setting to fix.
 */
export function loadSigningKey(
  raw: string | undefined,
  options?: { envName?: string },
): SigningKey | null {
  const label = options?.envName ?? DEFAULT_KEY_LABEL;
  const b64 = raw?.trim();
  if (!b64) return null;
  const pem = Buffer.from(b64, "base64").toString("utf8");
  if (!pem.includes("-----BEGIN")) {
    throw new Error(
      `${label} is set but does not decode to a PEM — supply the PKCS#8 private key PEM, base64-encoded`,
    );
  }
  let privateKey: KeyObject;
  try {
    privateKey = createPrivateKey(pem);
  } catch (e) {
    throw new Error(
      `${label} decodes to a PEM node:crypto cannot parse as a private key: ${errorMessage(e)}`,
    );
  }
  if (privateKey.asymmetricKeyType !== "ed25519") {
    throw new Error(
      `${label} must be an Ed25519 key (got ${privateKey.asymmetricKeyType ?? "unknown"})`,
    );
  }
  // derive the public half via a PEM round-trip (the KeyObject overload isn't
  // in the current @types/node surface; the bytes are identical either way).
  const publicKey = createPublicKey(privateKey.export({ type: "pkcs8", format: "pem" }).toString());
  const spkiDer = publicKey.export({ type: "spki", format: "der" });
  const publicKeyPem = publicKey.export({ type: "spki", format: "pem" }).toString();
  return {
    privateKey,
    publicKeyPem,
    fingerprint: createHash("sha256").update(spkiDer).digest("hex"),
  };
}

/** detached Ed25519 signature over the exact bytes, base64. */
export function signBytes(bytes: string | Buffer, key: SigningKey): string {
  const data = typeof bytes === "string" ? Buffer.from(bytes, "utf8") : bytes;
  // Ed25519 is a pure scheme: the digest argument MUST be null.
  return cryptoSign(null, data, key.privateKey).toString("base64");
}

/** verify a detached base64 signature against the exact bytes + an SPKI PEM
 * public key. Returns false (never throws) on a malformed signature/key, so a
 * verifier can report FAILED rather than crash on garbage input. */
export function verifyBytes(
  bytes: string | Buffer,
  signatureB64: string,
  publicKeyPem: string,
): boolean {
  try {
    const data = typeof bytes === "string" ? Buffer.from(bytes, "utf8") : bytes;
    const publicKey = createPublicKey(publicKeyPem);
    // Ed25519 only: `verify(null, ...)` would also accept an RSA or ECDSA key, and a result of
    // "true" is then reported as verifying under an Ed25519 key it never used
    if (publicKey.asymmetricKeyType !== "ed25519") return false;
    return cryptoVerify(null, data, publicKey, Buffer.from(signatureB64.trim(), "base64"));
  } catch {
    return false;
  }
}

/** sha256 fingerprint (hex) of an SPKI PEM public key — the same handle
 * {@link loadSigningKey} derives, computable by a verifier from the PEM alone. */
export function publicKeyFingerprint(publicKeyPem: string): string {
  const der = createPublicKey(publicKeyPem).export({
    type: "spki",
    format: "der",
  });
  return createHash("sha256").update(der).digest("hex");
}

/** the metadata block an artefact embeds when this key signs it. `sigFile` is
 * the sibling `.sig` filename (relative — beside the artefact). */
export function signatureMetadata(key: SigningKey, sigFile: string): SignatureMetadata {
  return {
    algorithm: SIGNATURE_ALGORITHM,
    public_key: key.publicKeyPem,
    fingerprint_sha256: key.fingerprint,
    detached_signature: sigFile,
  };
}
