import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { canonicalDigest, canonicalize, contentHash, withContentHash } from "./contentHash.ts";

/**
 * These pin the exact byte sequence, not just internal self-consistency. The
 * whole point of the module is that a signer and a verifier written years apart
 * agree, so a test that only checks `verify(sign(x))` would pass while both
 * halves drifted together.
 */

describe("canonicalize", () => {
  it("sorts keys at every depth", () => {
    expect(canonicalize({ b: 1, a: 2 })).toBe('{"a":2,"b":1}');
    expect(canonicalize({ z: { y: 1, x: 2 } })).toBe('{"z":{"x":2,"y":1}}');
  });

  it("hashes the content, not the construction order", () => {
    expect(canonicalize({ a: 1, b: 2 })).toBe(canonicalize({ b: 2, a: 1 }));
  });

  it("drops undefined but keeps null", () => {
    // JSON.stringify already omits an undefined property, so a signer hashing an
    // object and a verifier hashing its re-parsed JSON would otherwise disagree.
    // `signature: null` must stay — the honest-unsigned discipline reads it.
    expect(canonicalize({ a: undefined, b: 1 })).toBe('{"b":1}');
    expect(canonicalize({ signature: null })).toBe('{"signature":null}');
  });

  it("preserves array order, because order is content", () => {
    expect(canonicalize([3, 1, 2])).toBe("[3,1,2]");
    expect(canonicalize(["b", "a"])).not.toBe(canonicalize(["a", "b"]));
  });

  it("serialises scalars as plain JSON", () => {
    expect(canonicalize(null)).toBe("null");
    expect(canonicalize(42)).toBe("42");
    expect(canonicalize("x")).toBe('"x"');
    expect(canonicalize(true)).toBe("true");
    expect(canonicalize(undefined)).toBe("null");
  });

  it("escapes keys the way JSON does", () => {
    expect(canonicalize({ 'a"b': 1 })).toBe('{"a\\"b":1}');
  });

  it("survives a JSON round trip unchanged — the signer/verifier path", () => {
    const bundle = {
      schema: "infraweaver-evidence/1",
      subject: { repo: "acme/infra", commit: "deadbeef" },
      controls: [{ id: "A1.1", verdict: "fail" }],
      signature: null,
    };
    expect(canonicalize(JSON.parse(JSON.stringify(bundle)))).toBe(canonicalize(bundle));
  });
});

describe("contentHash", () => {
  it("excludes the hash and the signature that covers it", () => {
    // Neither can be included without making the value depend on itself.
    const body = { a: 1 };
    const expected = canonicalDigest(body);
    expect(contentHash(body)).toBe(expected);
    expect(contentHash({ ...body, content_hash: "sha256:stale" })).toBe(expected);
    expect(contentHash({ ...body, signature: { sig: "x" } })).toBe(expected);
  });

  it("is a sha256 over the canonical bytes, prefixed", () => {
    const body = { b: 2, a: 1 };
    const manual = createHash("sha256").update('{"a":1,"b":2}').digest("hex");
    expect(contentHash(body)).toBe(`sha256:${manual}`);
  });

  it("recomputes to the same value a verifier would derive", () => {
    const stamped = withContentHash({ subject: "x", findings: [1, 2] });
    expect(contentHash(stamped)).toBe(stamped.content_hash);
    // ...and after the round trip that actually happens in transit.
    expect(contentHash(JSON.parse(JSON.stringify(stamped)))).toBe(stamped.content_hash);
  });

  it("changes when the body changes", () => {
    expect(contentHash({ a: 1 })).not.toBe(contentHash({ a: 2 }));
  });
});
