/**
 * KEYLESS (Sigstore) signing gates — the opt-in checks for the SECOND evidence tier,
 * alongside the Ed25519 detached signature in [[signing]].
 *
 * The keyless tier signs with the workflow's ephemeral CI OIDC identity (Fulcio cert +
 * Rekor transparency log), so a verifier checks a certificate identity rather than a
 * pinned fingerprint. The signing itself performs live network calls and lives in the
 * host; this module holds only the enablement gates. The enablement env-var NAME is a
 * PARAMETER (it was a branded constant in the action).
 */

import { keylessOidcAvailable } from "./keylessOidc.ts";

/**
 * Opt-in check — keyless signing performs live Fulcio/Rekor calls, so it never
 * runs unless explicitly enabled. Distinct from {@link keylessSigningPossible}.
 *
 * `envName` is the host's own enablement variable (the action passes
 * `ARKWARDEN_KEYLESS_SIGNING`).
 */
export function keylessSigningEnabled(env: NodeJS.ProcessEnv, envName: string): boolean {
  const v = env[envName]?.trim().toLowerCase();
  return v === "true" || v === "1" || v === "yes";
}

/** True when keyless signing is both enabled AND an ambient OIDC identity was
 *  captured (see `setOidcTokenFetcher`). The emit tools gate on this. */
export function keylessSigningPossible(env: NodeJS.ProcessEnv, envName: string): boolean {
  return keylessSigningEnabled(env, envName) && keylessOidcAvailable();
}
