/**
 * The canonical serialisation a signed bundle's `content_hash` is taken over.
 *
 * WHY THIS IS A PACKAGE MODULE AND NOT A PRIVATE HELPER. It had two independent
 * implementations sitting on opposite sides of a signature — the Cloud SIGNER and
 * the offline VERIFIER (`arkwarden-mcp/src/evidence/verify.ts`) — each carrying a
 * comment telling the reader it must match the other exactly. Byte-for-byte ports held together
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
 * `@arkwarden/attest`'s `signing.verifyBytes` covers the DETACHED case, where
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
 *   4. **Serialised the way `JSON.stringify` serialises**, because the verifier
 *      holds a PARSED copy and the signer holds the object it built. A value with
 *      a `toJSON` (a `Date`, a `URL`, anything a signer might leave in a bundle)
 *      is replaced by what its `toJSON` returns, so a built `Date` hashes as its
 *      ISO string, which is what it becomes once parsed. A function or symbol
 *      value is omitted from an object and is `null` in an array, and a boxed
 *      primitive is its primitive. Hashing a built object therefore equals
 *      hashing its JSON round trip.
 *   5. **Bounded depth.** A cyclic or absurdly deep value throws instead of
 *      overflowing the stack, as `JSON.stringify` throws on a cycle.
 *
 * Pure, dependency-free, and deliberately NOT `JSON.stringify` with a replacer:
 * the replacer runs after the object is walked, which is too late to control key
 * order at every depth.
 */

import { createHash } from "node:crypto";

/** The deepest nesting `canonicalize` will walk before it throws. A bundle is a few levels deep; this is far past any real one. */
export const MAX_CANONICAL_DEPTH = 100;

/** What `JSON.stringify` leaves out of an object and turns into `null` in an array. */
function isOmitted(value: unknown): boolean {
  return value === undefined || typeof value === "function" || typeof value === "symbol";
}

/** `JSON.stringify`'s first step: a value with a `toJSON` is replaced by its result, given the key it sits under. */
function applyToJSON(value: unknown, key: string): unknown {
  if (value === null || (typeof value !== "object" && typeof value !== "bigint")) return value;
  const toJSON = (value as { toJSON?: unknown }).toJSON;
  return typeof toJSON === "function" ? toJSON.call(value, key) : value;
}

/** `value` has already been through `applyToJSON`, once, as `JSON.stringify` does. */
function canonical(value: unknown, depth: number): string {
  if (depth > MAX_CANONICAL_DEPTH)
    throw new Error(
      `canonicalize: value is nested deeper than ${MAX_CANONICAL_DEPTH} levels (a cycle?)`,
    );
  if (isOmitted(value)) return "null";
  // `JSON.stringify` writes NaN and ±Infinity as `null`, so `{"expires":1e999}` (which parses to
  // Infinity) and `{"expires":null}` would share a digest, and an edit from one to the other
  // would keep a signature over the hash valid while changing what a reader of the JSON sees.
  // JSON has no such number to sign, so there is no honest digest for one.
  if (
    (typeof value === "number" && !Number.isFinite(value)) ||
    (value instanceof Number && !Number.isFinite(value.valueOf()))
  )
    throw new Error("canonicalize: a non-finite number (NaN, Infinity) has no JSON form to hash");
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  // a boxed Number, String or Boolean is its primitive, as it is to JSON.stringify
  if (
    value instanceof Number ||
    value instanceof String ||
    value instanceof Boolean ||
    value instanceof BigInt
  )
    return JSON.stringify(value);
  if (Array.isArray(value))
    return `[${Array.from(value, (v, i) => canonical(applyToJSON(v, String(i)), depth + 1)).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .map(([k, v]) => [k, applyToJSON(v, k)] as const)
    .filter(([, v]) => !isOmitted(v))
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v, depth + 1)}`).join(",")}}`;
}

/**
 * Reduce a value to its canonical string form: the string `JSON.stringify`
 * would produce for it, with every object's keys sorted. A non-object
 * (including `null`) serialises as plain JSON, and `undefined` reaching here as
 * a bare value is `"null"`. Throws past `MAX_CANONICAL_DEPTH`, on a BigInt, as
 * `JSON.stringify` does, and on NaN or an infinity, which `JSON.stringify` would turn into
 * `null` and so make collide with a real `null`.
 *
 * An integer beyond `Number.MAX_SAFE_INTEGER` is accepted and hashed as the double it is,
 * so `9007199254740993` in a JSON text hashes as `9007199254740992`. That is deliberate:
 * this function sees parsed values, `JSON.parse` has already rounded the literal, and a
 * verifier that parses the same text arrives at the same double and the same digest.
 * Two literals that round to one double therefore share a digest; a signer that must tell
 * them apart has to carry the number as a string.
 */
export function canonicalize(value: unknown): string {
  return canonical(applyToJSON(value, ""), 0);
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
