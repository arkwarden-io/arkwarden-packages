import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  canonicalDigest,
  canonicalize,
  contentHash,
  MAX_CANONICAL_DEPTH,
  withContentHash,
} from "./contentHash.ts";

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
      schema: "arkwarden-evidence/1",
      subject: { repo: "acme/infra", commit: "deadbeef" },
      controls: [{ id: "A1.1", verdict: "fail" }],
      signature: null,
    };
    expect(canonicalize(JSON.parse(JSON.stringify(bundle)))).toBe(canonicalize(bundle));
  });
});

describe("canonicalize reads a value the way JSON.stringify does", () => {
  it("serialises a Date as its ISO string, as it is once parsed", () => {
    const at = new Date("2026-11-19T07:30:00.000Z");
    expect(canonicalize({ at })).toBe('{"at":"2026-11-19T07:30:00.000Z"}');
    expect(canonicalize({ at })).toBe(canonicalize(JSON.parse(JSON.stringify({ at }))));
    expect(canonicalDigest({ at })).toBe(canonicalDigest({ at: at.toISOString() }));
    // an invalid Date's toJSON is null
    expect(canonicalize({ at: new Date(Number.NaN) })).toBe('{"at":null}');
    expect(canonicalize(at)).toBe('"2026-11-19T07:30:00.000Z"');
  });

  it("calls toJSON with the key the value sits under, and once per value", () => {
    const seen: string[] = [];
    const tagged = {
      toJSON(key: string) {
        seen.push(key);
        return { nested: { toJSON: () => "once" } };
      },
    };
    const built = { a: tagged, list: [tagged] };
    const expected = '{"a":{"nested":"once"},"list":[{"nested":"once"}]}';
    expect(canonicalize(built)).toBe(expected);
    expect(JSON.stringify(built)).toBe(expected);
    expect(seen).toEqual(["a", "0", "a", "0"]);
  });

  it("omits a function or symbol from an object and writes null in an array", () => {
    const built = {
      f: () => 1,
      s: Symbol("x"),
      u: undefined,
      ok: 1,
      list: [() => 1, undefined, 2],
    };
    expect(canonicalize(built)).toBe('{"list":[null,null,2],"ok":1}');
    expect(canonicalize(built)).toBe(canonicalize(JSON.parse(JSON.stringify(built))));
  });

  it("reads a boxed primitive as its primitive and a sparse array hole as null", () => {
    const boxed = { n: Object(3), s: Object("x"), b: Object(true) };
    expect(canonicalize(boxed)).toBe('{"b":true,"n":3,"s":"x"}');
    // biome-ignore lint/suspicious/noSparseArray: a hole is the point
    expect(canonicalize([1, , 3])).toBe("[1,null,3]");
  });

  it("throws on NaN and the infinities rather than hashing them as null", () => {
    for (const n of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(() => canonicalize({ n }), String(n)).toThrow(/non-finite/);
      expect(() => canonicalize([n]), String(n)).toThrow(/non-finite/);
      expect(() => canonicalize(Object(n)), String(n)).toThrow(/non-finite/);
    }
  });

  it("does not let an overflowing number share a digest with null", () => {
    // 1e999 parses to Infinity: the edit that used to keep a signed content_hash valid
    const signed = JSON.parse('{"expires":null,"n":1}');
    const edited = JSON.parse('{"expires":1e999,"n":1}');
    expect(() => canonicalDigest(edited)).toThrow(/non-finite/);
    expect(canonicalDigest(signed)).toMatch(/^sha256:/);
  });

  it("throws on a BigInt, as JSON.stringify does", () => {
    expect(() => canonicalize({ n: 1n })).toThrow(TypeError);
  });

  it("hashes a built object the same as its JSON round trip", () => {
    const built = {
      schema: "arkwarden-evidence/1",
      generated_at: new Date("2026-11-19T07:30:00Z"),
      controls: [{ id: "A1.1", checked: new Date("2026-11-18T00:00:00Z"), note: undefined }],
      url: new URL("https://example.com/a?b=1"),
      signature: null,
    };
    const parsed = JSON.parse(JSON.stringify(built));
    expect(canonicalDigest(built)).toBe(canonicalDigest(parsed));
    expect(contentHash(built)).toBe(contentHash(parsed));
  });
});

describe("canonicalize depth limit", () => {
  const nest = (depth: number): unknown => {
    let node: unknown = "leaf";
    for (let i = 0; i < depth; i++) node = { n: node };
    return node;
  };

  it("serialises a value at the limit", () => {
    expect(() => canonicalize(nest(MAX_CANONICAL_DEPTH))).not.toThrow();
  });

  it("throws past the limit rather than overflowing the stack", () => {
    expect(() => canonicalize(nest(MAX_CANONICAL_DEPTH + 1))).toThrow(/nested deeper/);
    expect(() => canonicalize(nest(100_000))).toThrow(/nested deeper/);
  });

  it("throws on a cycle, through an object or an array", () => {
    const loop: Record<string, unknown> = { a: 1 };
    loop.self = loop;
    expect(() => canonicalize(loop)).toThrow(/nested deeper/);
    const list: unknown[] = [];
    list.push(list);
    expect(() => canonicalize(list)).toThrow(/nested deeper/);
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
