/**
 * The canonical serialisation a signed bundle's `content_hash` is taken over.
 *
 * WHY THIS IS A PACKAGE MODULE AND NOT A PRIVATE HELPER. It had two independent
 * implementations sitting on opposite sides of a signature — the Cloud SIGNER
 * (`infraweaver-ui/src/domain/evidence/evidence.ts`) and the offline VERIFIER
 * (`infraweaver-mcp/src/evidence/verify.ts`) — each carrying a comment telling
 * the reader it must match the other exactly. Byte-for-byte ports held together
 * by a comment are the definition of a seam that will eventually part, and this
 * one parts badly in both directions: drift makes every genuine bundle fail to
 * verify, and an auditor holding a real artefact is told it is not real.
 *
 * WHY IT LIVES IN `core` AND NOT IN `attest`. It is a ~40-line canonicaliser whose
 * only import is `node:crypto`; nothing about it needs a signing stack. Behind
 * `attest` it dragged four `@sigstore/*` packages into the Cloud app, which signs
 * bundles but never runs a signing ceremony in that process. The hash is a
 * serialisation rule, and it is depended on by code that has no business
 * installing a signer.
 *
 * `@infraweaver-io/attest`'s `signing.verifyBytes` covers the DETACHED case, where
 * the signature is over an artefact's exact bytes and no canonicalisation is
 * needed. This is the EMBEDDED
 * case: the hash is over the bundle's own body, so the body must be reduced to
 * one agreed byte sequence before hashing — the signer and the verifier reach
 * that sequence by different routes (an object it just built vs. an object it
 * just parsed from JSON) and must land on the same bytes anyway.
 *
 * THE THREE RULES, and why each is load-bearing:
 *
 *   1. **Keys sorted.** JSON object order is insertion order, and a bundle that
 *      round-trips through a database or a JSON serialiser can come back with
 *      its keys in a different order. Sorting makes the hash a function of the
 *      CONTENT rather than of how the object happened to be built.
 *   2. **`undefined` dropped, `null` kept.** `JSON.stringify` already omits an
 *      undefined property, so a signer that hashed the object and a verifier
 *      that hashed its re-parsed JSON would otherwise disagree about every
 *      optional field. `null` is a real value and stays — the envelope's
 *      honest-unsigned discipline depends on `signature: null` being
 *      distinguishable from an absent key.
 *   3. **Array order preserved.** A list's order is content. Sorting it would
 *      make two genuinely different bundles hash alike.
 *
 * Pure, dependency-free, and deliberately NOT `JSON.stringify` with a replacer:
 * the replacer runs after the object is walked, which is too late to control key
 * order at every depth.
 */

import { createHash } from "node:crypto";

/**
 * Reduce a value to its canonical string form. Recursive; safe on any
 * JSON-compatible value. A non-object (including `null`) serialises as plain
 * JSON — the `?? "null"` covers `undefined` reaching here as a bare value, which
 * `JSON.stringify` returns `undefined` for rather than a string.
 */
export function canonicalize(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalize(v)}`).join(",")}}`;
}

/** The `sha256:…` digest of a value's canonical form. */
export function canonicalDigest(value: unknown): string {
  return `sha256:${createHash("sha256").update(canonicalize(value)).digest("hex")}`;
}

/**
 * A bundle's `content_hash`, computed over its BODY — everything except the hash
 * itself and the signature that covers it.
 *
 * Those two exclusions are what make the hash recomputable. `content_hash`
 * cannot cover itself, and the signature is taken over the hash, so including
 * either would make the value depend on itself. A verifier strips the same two
 * fields and must arrive at the same digest.
 */
export function contentHash(bundle: Readonly<Record<string, unknown>>): string {
  const { content_hash: _hash, signature: _signature, ...body } = bundle;
  return canonicalDigest(body);
}

/** Attach (or refresh) a bundle's `content_hash`. Pure — returns a new object. */
export function withContentHash<T extends Record<string, unknown>>(
  body: T,
): T & { content_hash: string } {
  return { ...body, content_hash: contentHash(body) };
}
