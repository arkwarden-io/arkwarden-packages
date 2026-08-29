import * as core from "@infraweaver-io/core/contentHash";
import { describe, expect, it } from "vitest";
import * as shim from "./contentHash.ts";

/**
 * The shim's only job is to keep `@infraweaver-io/attest/contentHash` resolving
 * to the SAME functions `core` exports, for consumers on `^0.1.x` that have not
 * migrated yet.
 *
 * Identity comparison, not behaviour comparison, on purpose: a behavioural test
 * here would pass just as happily against a copy-pasted second implementation,
 * which is exactly the thing the move was meant to eliminate. `toBe` fails the
 * moment this file stops being a re-export.
 */

describe("attest/contentHash deprecation shim", () => {
  it("re-exports the identical functions from core", () => {
    expect(shim.canonicalize).toBe(core.canonicalize);
    expect(shim.canonicalDigest).toBe(core.canonicalDigest);
    expect(shim.contentHash).toBe(core.contentHash);
    expect(shim.withContentHash).toBe(core.withContentHash);
  });

  it("re-exports core's whole surface, so a new export cannot be silently missed", () => {
    expect(Object.keys(shim).sort()).toEqual(Object.keys(core).sort());
  });
});
