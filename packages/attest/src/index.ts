export type { InTotoStatement } from "./keyless.ts";
export {
  buildInTotoStatement,
  keylessBundlePath,
  keylessSigningEnabled,
  keylessSigningPossible,
  keylessSignStatement,
} from "./keyless.ts";
export type { OidcTokenFetcher } from "./keylessOidc.ts";
export {
  fetchSigstoreOidcToken,
  keylessOidcAvailable,
  SIGSTORE_OIDC_AUDIENCE,
  setOidcTokenFetcher,
} from "./keylessOidc.ts";
export type { SignatureMetadata, SigningKey } from "./signing.ts";
export {
  loadSigningKey,
  publicKeyFingerprint,
  SIGNATURE_ALGORITHM,
  signatureMetadata,
  signBytes,
  verifyBytes,
} from "./signing.ts";
export type {
  CompromisedRelease,
  ToolchainIntegrity,
  ToolchainIntegrityOptions,
  ToolVersionProbe,
} from "./toolchainIntegrity.ts";
export {
  compromisedRelease,
  compromisedToolMessage,
  createToolchainIntegrity,
  parseToolVersion,
} from "./toolchainIntegrity.ts";
export type { VerifyEvidenceCliParams } from "./verifyEvidence.ts";
export { runVerifyEvidenceCli } from "./verifyEvidence.ts";
