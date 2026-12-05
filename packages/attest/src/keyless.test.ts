import { afterEach, describe, expect, it } from "vitest";
import { keylessSigningEnabled, keylessSigningPossible } from "./keyless.ts";
import { setOidcTokenFetcher } from "./keylessOidc.ts";

// These cover the enablement gates.

// Both of these were branded constants in the action; they are the caller's
// values now.
const KEYLESS_SIGNING_ENV = "ARKWARDEN_KEYLESS_SIGNING";

afterEach(() => {
  setOidcTokenFetcher(undefined);
});

describe("keylessSigningEnabled", () => {
  it("is true only for explicit truthy opt-in values", () => {
    for (const v of ["true", "1", "yes", "TRUE", " Yes "]) {
      expect(keylessSigningEnabled({ [KEYLESS_SIGNING_ENV]: v }, KEYLESS_SIGNING_ENV)).toBe(true);
    }
    for (const v of [undefined, "", "false", "0", "no", "off"]) {
      expect(
        keylessSigningEnabled(
          { [KEYLESS_SIGNING_ENV]: v } as NodeJS.ProcessEnv,
          KEYLESS_SIGNING_ENV,
        ),
      ).toBe(false);
    }
  });

  it("reads the env-var name it is given, not a hard-coded one", () => {
    expect(keylessSigningEnabled({ OTHER_PRODUCT_KEYLESS: "true" }, "OTHER_PRODUCT_KEYLESS")).toBe(
      true,
    );
    expect(keylessSigningEnabled({ OTHER_PRODUCT_KEYLESS: "true" }, KEYLESS_SIGNING_ENV)).toBe(
      false,
    );
  });
});

describe("keylessSigningPossible", () => {
  it("requires BOTH the opt-in AND a captured OIDC identity", () => {
    const enabled = { [KEYLESS_SIGNING_ENV]: "true" } as NodeJS.ProcessEnv;
    // enabled but no ambient OIDC (off-CI) → not possible
    setOidcTokenFetcher(undefined);
    expect(keylessSigningPossible(enabled, KEYLESS_SIGNING_ENV)).toBe(false);
    // OIDC captured but not enabled → not possible
    setOidcTokenFetcher(async () => "jwt");
    expect(keylessSigningPossible({} as NodeJS.ProcessEnv, KEYLESS_SIGNING_ENV)).toBe(false);
    // both → possible
    expect(keylessSigningPossible(enabled, KEYLESS_SIGNING_ENV)).toBe(true);
  });
});
