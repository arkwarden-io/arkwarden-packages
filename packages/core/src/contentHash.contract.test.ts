import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { canonicalize, contentHash } from "./contentHash.ts";

/**
 * Content-hash contract (contracts/content-hash.json).
 *
 * This module is the SIGNER's canonicaliser. The offline VERIFIER in
 * `arkwarden-mcp/src/evidence/verify.ts` is a deliberate fork — that server
 * publishes publicly and cannot depend on this package — so nothing type-checks
 * the pair. The fixture does: both sides must reduce the same bundle to the same
 * canonical bytes and the same digest.
 */

const ownUrl = new URL("../../../contracts/content-hash.json", import.meta.url);
const own = readFileSync(ownUrl, "utf8");
const contract = JSON.parse(own) as {
  bundle: Record<string, unknown>;
  canonical: string;
  content_hash: string;
  number_cases: (
    | { json: string; expect: "reject" }
    | { json: string; expect: "accept"; canonical: string; content_hash: string }
  )[];
};

describe("content-hash contract", () => {
  it("canonicalises the fixture body to exactly the fixture bytes", () => {
    const { content_hash: _hash, signature: _sig, ...body } = contract.bundle;
    // JSON cannot carry `undefined`; add one so rule 2 (dropped, unlike null)
    // is exercised against the pinned bytes rather than only self-consistently.
    const withUndefined = { ...body, nested: { ...(body.nested as object), dropped: undefined } };
    expect(canonicalize(withUndefined)).toBe(contract.canonical);
  });

  it("digests the fixture bundle to exactly the fixture content_hash", () => {
    expect(contentHash(contract.bundle)).toBe(contract.content_hash);
  });

  it("holds the number edge cases: no finite double is rejected, an unsafe integer hashes as its double", () => {
    // both cases are pinned, so a fork cannot quietly hash Infinity as null, nor start
    // rejecting (or preserving) integers beyond 2^53 while the signer does not
    expect(contract.number_cases.map((c) => c.expect)).toEqual(["reject", "accept"]);
    for (const c of contract.number_cases) {
      const parsed = JSON.parse(c.json) as Record<string, unknown>;
      if (c.expect === "reject") {
        expect(() => contentHash(parsed), c.json).toThrow(/non-finite/);
      } else {
        expect(canonicalize(parsed), c.json).toBe(c.canonical);
        expect(contentHash(parsed), c.json).toBe(c.content_hash);
      }
    }
  });

  it("matches the sibling repo's copy byte-for-byte", (ctx) => {
    // Skips when ../arkwarden-mcp isn't checked out (a standalone local run), but FAILS under
    // ADOPTION_SIBLINGS_REQUIRED, which the CI job that checks the siblings out sets.
    const siblingUrl = new URL(
      "../../../../arkwarden-mcp/contracts/content-hash.json",
      import.meta.url,
    );
    let sibling: string;
    try {
      sibling = readFileSync(siblingUrl, "utf8");
    } catch (err) {
      if (["1", "true"].includes(process.env.ADOPTION_SIBLINGS_REQUIRED ?? "")) {
        throw new Error(
          `ADOPTION_SIBLINGS_REQUIRED is set but ${fileURLToPath(siblingUrl)} is missing: fix the checkout step rather than unset the flag`,
          { cause: err },
        );
      }
      ctx.skip();
      return;
    }
    expect(sibling).toBe(own);
  });
});
