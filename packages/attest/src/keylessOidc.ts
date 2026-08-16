/**
 * The ambient-OIDC-identity seam for KEYLESS (Sigstore) signing.
 *
 * Emit tools run DURING an agent loop — after the host has scrubbed
 * `ACTIONS_ID_TOKEN_REQUEST_*` from the env — so they cannot call
 * `core.getIDToken()` or read those vars themselves. The host snapshots the
 * request credentials early and installs a fetcher here; this module hands
 * Fulcio a fresh `sigstore`-audience token at emit time.
 *
 * WHY A FETCHER RATHER THAN THE CREDENTIALS. The action's version stashed the
 * GitHub OIDC request creds and called `fetchOidcIdToken` from its GitHub
 * plumbing. That would make `attest` depend on `ci`, which is backwards — the
 * attestation layer must not know what a GitHub App is. Installing a
 * `(audience) => Promise<string>` closure keeps the identity provider entirely
 * on the host's side of the boundary, and makes a non-GitHub OIDC provider a
 * drop-in rather than a fork.
 */

/** Fulcio's required OIDC audience for the public-good instance. */
export const SIGSTORE_OIDC_AUDIENCE = "sigstore" as const;

/** Mints an OIDC JWT for the given audience. */
export type OidcTokenFetcher = (audience: string) => Promise<string>;

let fetcher: OidcTokenFetcher | undefined;

/**
 * Install the host's OIDC token fetcher. Call once at startup, BEFORE the
 * restricted-mode env scrub, e.g.
 * `setOidcTokenFetcher((aud) => fetchOidcIdToken(readOidcCreds()!, aud))`.
 *
 * Pass `undefined` off-CI (or when the workflow lacks `id-token: write`), which
 * simply disables keyless signing — there is no ambient identity to sign with.
 */
export function setOidcTokenFetcher(next: OidcTokenFetcher | undefined): void {
  fetcher = next;
}

/** True when an ambient OIDC identity was captured — i.e. keyless signing is
 *  possible. */
export function keylessOidcAvailable(): boolean {
  return fetcher !== undefined;
}

/** Fetch a fresh `sigstore`-audience OIDC JWT for Fulcio. Throws when no
 *  fetcher was installed (off-CI, or the workflow lacks id-token:write). */
export async function fetchSigstoreOidcToken(): Promise<string> {
  if (!fetcher) {
    throw new Error(
      "keyless signing needs an ambient OIDC identity, but none was captured — " +
        "run inside GitHub Actions with `permissions: id-token: write`.",
    );
  }
  return fetcher(SIGSTORE_OIDC_AUDIENCE);
}
