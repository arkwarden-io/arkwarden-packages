import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { canonicalize, contentHash } from "./contentHash.ts";

/**
 * Content-hash contract (contracts/content-hash.json).
 *
 * This module is the SIGNER's canonicaliser. The offline VERIFIER in
 * `infraweaver-mcp/src/evidence/verify.ts` is a deliberate fork — that server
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

  it("matches the sibling repo's copy byte-for-byte", (ctx) => {
    // Skips when ../infraweaver-mcp isn't checked out (isolated CI) — the same
    // honest-limit pattern the workspace's other contract tests use.
    const siblingUrl = new URL(
      "../../../../infraweaver-mcp/contracts/content-hash.json",
      import.meta.url,
    );
    let sibling: string;
    try {
      sibling = readFileSync(siblingUrl, "utf8");
    } catch {
      ctx.skip();
      return;
    }
    expect(sibling).toBe(own);
  });
});
