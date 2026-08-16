import { afterEach, describe, expect, it, vi } from "vitest";
import {
  fetchSigstoreOidcToken,
  keylessOidcAvailable,
  SIGSTORE_OIDC_AUDIENCE,
  setOidcTokenFetcher,
} from "./keylessOidc.ts";

afterEach(() => {
  setOidcTokenFetcher(undefined);
});

describe("setOidcTokenFetcher", () => {
  it("reports availability only once a fetcher is installed", () => {
    expect(keylessOidcAvailable()).toBe(false);
    setOidcTokenFetcher(async () => "jwt");
    expect(keylessOidcAvailable()).toBe(true);
    setOidcTokenFetcher(undefined);
    expect(keylessOidcAvailable()).toBe(false);
  });
});

describe("fetchSigstoreOidcToken", () => {
  it("asks the installed fetcher for the sigstore audience specifically", async () => {
    // Fulcio requires the token's `aud` to be exactly "sigstore" — distinct from
    // whatever audience the host uses for its own API. Passing the wrong one is
    // a silent auth failure at signing time, so the audience is pinned here.
    const fetcher = vi.fn(async () => "the-jwt");
    setOidcTokenFetcher(fetcher);

    await expect(fetchSigstoreOidcToken()).resolves.toBe("the-jwt");
    expect(fetcher).toHaveBeenCalledWith(SIGSTORE_OIDC_AUDIENCE);
    expect(SIGSTORE_OIDC_AUDIENCE).toBe("sigstore");
  });

  it("throws a directive error when no identity was captured", async () => {
    await expect(fetchSigstoreOidcToken()).rejects.toThrow(/id-token: write/);
  });
});
