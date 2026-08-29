/**
 * The VERIFIER CORE — offline verification of a signed compliance artefact.
 *
 * Checks the detached Ed25519 signature (`<bundle>.sig`, base64) over the
 * bundle's EXACT bytes against the SPKI public-key PEM. No network, no private
 * key, no CI context — an auditor can run it anywhere. Exit 0 = signature OK;
 * exit 1 = verification failed / unreadable input.
 *
 * This is the one component whose licence is deliberately more permissive than
 * the rest of the stack, because an attestation only the vendor can verify is
 * worthless to an auditor. The published MIT verifier is a separate PRODUCT
 * package that wraps this core and ships under its own name — which is exactly
 * why the product name, the example artefact path and the subcommand are
 * parameters here rather than constants.
 */
import { readFileSync } from "node:fs";
import { errorMessage } from "@infraweaver-io/core/errors";
import { publicKeyFingerprint, verifyBytes } from "./signing.ts";

export interface VerifyEvidenceCliParams {
  args: string[];
  /** program name as invoked, printed in the usage line. */
  prog: string;
  /** subcommand name; omit for a standalone verifier binary with no subcommand. */
  command?: string | undefined;
  /** product name in the usage prose (the action passes `PRODUCT_NAME`). */
  productName: string;
  /** example artefact path in the usage text, e.g. `compliance/infraweaver-evidence.json`. */
  exampleArtifact: string;
  showHelp?: boolean | undefined;
}

function usageLine(params: VerifyEvidenceCliParams): string {
  const command = params.command ? `${params.command} ` : "";
  return `usage: ${params.prog} ${command}<bundle> <sig> <pubkey>`;
}

function printUsage(params: VerifyEvidenceCliParams, stream: typeof console.log): void {
  stream(`${usageLine(params)}\n`);
  stream(`verify a ${params.productName} compliance artefact's detached Ed25519 signature:`);
  stream(`  <bundle>   the signed file (e.g. ${params.exampleArtifact})`);
  stream("  <sig>      the detached signature beside it (base64, e.g. …-evidence.json.sig)");
  stream("  <pubkey>   the signer's public key (SPKI PEM — also embedded in the bundle's");
  stream("             `signature.public_key` metadata)");
  stream("");
  stream("exits 0 when the signature verifies over the bundle's exact bytes, 1 otherwise.");
}

function readFileOrExit(path: string, what: string): Buffer {
  try {
    return readFileSync(path);
  } catch (e) {
    console.error(`could not read the ${what} at ${path}: ${errorMessage(e)}`);
    process.exit(1);
  }
}

export async function runVerifyEvidenceCli(params: VerifyEvidenceCliParams): Promise<void> {
  if (params.showHelp || params.args.includes("--help") || params.args.includes("-h")) {
    printUsage(params, console.log);
    return;
  }
  const positional = params.args.filter((a) => !a.startsWith("-"));
  if (positional.length !== 3) {
    console.error(`expected exactly 3 arguments, got ${positional.length}\n`);
    printUsage(params, console.error);
    process.exit(1);
  }
  const [bundlePath, sigPath, pubkeyPath] = positional as [string, string, string];
  const bundle = readFileOrExit(bundlePath, "bundle");
  const sig = readFileOrExit(sigPath, "signature").toString("utf8");
  const pubkey = readFileOrExit(pubkeyPath, "public key").toString("utf8");

  if (verifyBytes(bundle, sig, pubkey)) {
    let fingerprint = "";
    try {
      fingerprint = ` (key sha256:${publicKeyFingerprint(pubkey)})`;
    } catch {
      /* verified above, so the key parsed — fingerprint is best-effort display */
    }
    console.log(
      `signature OK — ${bundlePath} verifies under the supplied Ed25519 key${fingerprint}`,
    );
    return;
  }
  console.error(
    `signature verification FAILED — ${bundlePath} does not verify under ${pubkeyPath} ` +
      "(the file was modified, the signature belongs to different bytes, or the key is wrong)",
  );
  process.exit(1);
}
