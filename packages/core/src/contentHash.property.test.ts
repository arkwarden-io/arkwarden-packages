import { test } from "@fast-check/vitest";
import fc from "fast-check";
import { canonicalDigest, canonicalize, contentHash } from "./contentHash.ts";

// The example tests pin known bytes; these pin the three rules for ANY
// JSON-shaped bundle, because the signer and the verifier reach the canonical
// form by different routes and a gap in either rule is a signature that will
// not verify.

/** The same value with every object's keys in reverse insertion order. */
function reverseKeys(value: unknown): unknown {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(reverseKeys);
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .reverse()
      .map(([k, v]) => [k, reverseKeys(v)]),
  );
}

describe("canonicalize (properties)", () => {
  test.prop([fc.jsonValue()])("does not depend on key order", (value) => {
    expect(canonicalDigest(reverseKeys(value))).toBe(canonicalDigest(value));
  });

  test.prop([fc.jsonValue()])("survives a JSON round trip unchanged", (value) => {
    // The verifier hashes what it PARSED; the signer hashes what it BUILT.
    expect(canonicalize(JSON.parse(JSON.stringify(value)))).toBe(canonicalize(value));
  });

  // Dates, boxed values, Maps, Sets, typed arrays, sparse arrays and null-prototype
  // objects: what a signer can have built that JSON turns into something else.
  const built = fc.anything({
    withDate: true,
    withBoxedValues: true,
    withMap: true,
    withSet: true,
    withTypedArray: true,
    withSparseArray: true,
    withNullPrototype: true,
  });

  test.prop([built])("a built value hashes the same as its JSON round trip", (value) => {
    const json = JSON.stringify(value);
    fc.pre(json !== undefined);
    // A boxed NaN or Infinity has no JSON form: canonicalize refuses it (see contentHash.ts)
    // while JSON.stringify writes null, so there is no round trip to compare.
    let built: string;
    try {
      built = canonicalize(value);
    } catch (error) {
      fc.pre(!String(error).includes("non-finite number"));
      throw error;
    }
    expect(canonicalize(JSON.parse(json))).toBe(built);
  });

  test.prop([fc.jsonValue()])("is a fixed point of parse-then-canonicalize", (value) => {
    const once = canonicalize(value);
    expect(canonicalize(JSON.parse(once))).toBe(once);
  });

  test.prop([fc.dictionary(fc.string(), fc.jsonValue()), fc.string()])(
    "drops an undefined property but keeps null",
    (body, key) => {
      fc.pre(!(key in body));
      expect(canonicalize({ ...body, [key]: undefined })).toBe(canonicalize(body));
      expect(canonicalize({ ...body, [key]: null })).not.toBe(canonicalize(body));
    },
  );
});

describe("contentHash (properties)", () => {
  test.prop([fc.dictionary(fc.string(), fc.jsonValue()), fc.string(), fc.jsonValue()])(
    "ignores the hash and signature it is stored beside",
    (body, hash, signature) => {
      const { content_hash: _h, signature: _s, ...rest } = body;
      expect(contentHash({ ...rest, content_hash: hash, signature })).toBe(contentHash(rest));
    },
  );
});
