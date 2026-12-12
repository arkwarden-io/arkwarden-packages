/**
 * The VERIFIER CORE — offline verification of a signed compliance artefact.
 *
 * Checks the detached Ed25519 signature (`<bundle>.sig`, base64) over the
 * bundle's EXACT bytes against the SPKI public-key PEM. No network, no private
 * key, no CI context — an auditor can run it anywhere. Exit 0 = signature OK;
 * exit 1 = verification failed / unreadable input; exit 2 = refused because the signer
 * was not pinned.
 *
 * WHICH KEY. A signature only means something against a key the verifier got from
 * somewhere other than the bundle: anyone can re-sign a bundle and embed their own
 * key in its `signature.public_key` metadata. So the key must come from a trusted
 * source, and the verifier refuses the bundle's own embedded key unless the caller
 * says `--allow-embedded-key`, in which case a pass is reported as an integrity
 * check only. `--fingerprint <sha256>` pins the signer: the key must hash to it.
 *
 * THE PIN IS REQUIRED. Without `--fingerprint` the verifier refuses (exit 2) before
 * reading anything, because a pass under an unpinned key only proves that somebody holding
 * that key signed the file, and a script gating on the exit status cannot tell that from a
 * pinned pass. `--allow-unpinned` opts out: it verifies as before and prints a warning.
 * The embedded-key refusal is a hint for an operator who copied the key out of the
 * bundle, not the trust control.
 *
 * This is the one component whose licence is deliberately more permissive than
 * the rest of the stack, because an attestation only the vendor can verify is
 * worthless to an auditor. The published MIT verifier is a separate PRODUCT
 * package that wraps this core and ships under its own name — which is exactly
 * why the product name, the example artefact path and the subcommand are
 * parameters here rather than constants.
 */
import { readFileSync } from "node:fs";
import { errorMessage } from "@arkwarden/core/errors";
import { publicKeyFingerprint, verifyBytes } from "./signing.ts";

export interface VerifyEvidenceCliParams {
  args: string[];
  /** program name as invoked, printed in the usage line. */
  prog: string;
  /** subcommand name; omit for a standalone verifier binary with no subcommand. */
  command?: string | undefined;
  /** product name in the usage prose (the action passes `PRODUCT_NAME`). */
  productName: string;
  /** example artefact path in the usage text, e.g. `compliance/arkwarden-evidence.json`. */
  exampleArtifact: string;
  showHelp?: boolean | undefined;
}

interface ParsedArgs {
  positional: string[];
  fingerprint?: string;
  allowEmbeddedKey: boolean;
  allowUnpinned: boolean;
  /** a flag or flag value the verifier does not understand. */
  problem?: string;
}

const SHA256_HEX = /^[0-9a-f]{64}$/;

function usageLine(params: VerifyEvidenceCliParams): string {
  const command = params.command ? `${params.command} ` : "";
  return `usage: ${params.prog} ${command}<bundle> <sig> <pubkey> (--fingerprint <sha256> | --allow-unpinned) [--allow-embedded-key]`;
}

function printUsage(params: VerifyEvidenceCliParams, stream: typeof console.log): void {
  stream(`${usageLine(params)}\n`);
  stream(`verify a ${params.productName} compliance artefact's detached Ed25519 signature:`);
  stream(`  <bundle>   the signed file (e.g. ${params.exampleArtifact})`);
  stream("  <sig>      the detached signature beside it (base64, e.g. …-evidence.json.sig)");
  stream(
    "  <pubkey>   the signer's public key (SPKI PEM), obtained from the publisher out of band —",
  );
  stream(
    "             NOT copied from the bundle, whose own key proves nothing about who signed it",
  );
  stream("");
  stream(
    "  --fingerprint <sha256>   pin the signer: the key must hash to this value (hex, from the",
  );
  stream("                           publisher), otherwise verification fails. Required");
  stream(
    "  --allow-unpinned         verify without a pin; the key is trusted only as far as where",
  );
  stream("                           you got it from, and a warning says so");
  stream(
    "  --allow-embedded-key     accept a key that is the bundle's own `signature.public_key`.",
  );
  stream("                           A pass then proves the file is intact, not who signed it");
  stream("");
  stream("exits 0 when the signature verifies over the bundle's exact bytes, 1 when it does not,");
  stream("and 2 when neither --fingerprint nor --allow-unpinned was given.");
}

function parseArgs(args: string[]): ParsedArgs {
  const out: ParsedArgs = { positional: [], allowEmbeddedKey: false, allowUnpinned: false };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] as string;
    if (arg === "--allow-embedded-key") {
      out.allowEmbeddedKey = true;
    } else if (arg === "--allow-unpinned") {
      out.allowUnpinned = true;
    } else if (arg === "--fingerprint" || arg.startsWith("--fingerprint=")) {
      const value = arg === "--fingerprint" ? args[++i] : arg.slice("--fingerprint=".length);
      const normalised = value
        ?.trim()
        .toLowerCase()
        .replace(/^sha256:/, "");
      if (!normalised || !SHA256_HEX.test(normalised)) {
        out.problem = "--fingerprint takes a sha256 fingerprint: 64 hexadecimal characters";
      } else {
        out.fingerprint = normalised;
      }
    } else if (arg.startsWith("-")) {
      out.problem = `unknown option ${arg}`;
    } else {
      out.positional.push(arg);
    }
  }
  return out;
}

function readFileOrExit(path: string, what: string): Buffer {
  try {
    return readFileSync(path);
  } catch (e) {
    console.error(`could not read the ${what} at ${path}: ${errorMessage(e)}`);
    process.exit(1);
  }
}

/**
 * The fingerprints of every key the bundle itself carries: any `public_key` PEM or
 * `fingerprint_sha256` string in its JSON. A bundle that is not JSON carries none we
 * can see, and a key that does not parse is skipped.
 */
function embeddedFingerprints(bundle: Buffer): Set<string> {
  const found = new Set<string>();
  let root: unknown;
  try {
    root = JSON.parse(bundle.toString("utf8"));
  } catch {
    return found;
  }
  const walk = (node: unknown, depth: number): void => {
    if (depth > 8 || node === null || typeof node !== "object") return;
    for (const [key, value] of Object.entries(node)) {
      if (key === "public_key" && typeof value === "string") {
        try {
          found.add(publicKeyFingerprint(value));
        } catch {
          /* not a key */
        }
      } else if (key === "fingerprint_sha256" && typeof value === "string") {
        found.add(
          value
            .trim()
            .toLowerCase()
            .replace(/^sha256:/, ""),
        );
      } else {
        walk(value, depth + 1);
      }
    }
  };
  walk(root, 0);
  return found;
}

export async function runVerifyEvidenceCli(params: VerifyEvidenceCliParams): Promise<void> {
  if (params.showHelp || params.args.includes("--help") || params.args.includes("-h")) {
    printUsage(params, console.log);
    return;
  }
  const parsed = parseArgs(params.args);
  if (parsed.problem) {
    console.error(`${parsed.problem}\n`);
    printUsage(params, console.error);
    process.exit(1);
  }
  const { positional } = parsed;
  if (positional.length !== 3) {
    console.error(`expected exactly 3 arguments, got ${positional.length}\n`);
    printUsage(params, console.error);
    process.exit(1);
  }
  if (parsed.fingerprint === undefined && !parsed.allowUnpinned) {
    console.error(
      "refusing to verify without a pinned signer: pass --fingerprint <sha256> with the key " +
        "fingerprint the publisher gave you, or --allow-unpinned to accept the supplied key " +
        "as it is (a pass then proves only that the holder of that key signed the file)\n",
    );
    printUsage(params, console.error);
    process.exit(2);
  }
  const [bundlePath, sigPath, pubkeyPath] = positional as [string, string, string];
  const bundle = readFileOrExit(bundlePath, "bundle");
  const sig = readFileOrExit(sigPath, "signature").toString("utf8");
  const pubkey = readFileOrExit(pubkeyPath, "public key").toString("utf8");

  let fingerprint: string | undefined;
  try {
    fingerprint = publicKeyFingerprint(pubkey);
  } catch {
    /* an unparseable key fails verification below, with the usual message */
  }

  let integrityOnly = false;
  if (fingerprint !== undefined) {
    if (parsed.fingerprint !== undefined) {
      if (fingerprint !== parsed.fingerprint) {
        console.error(
          `the key at ${pubkeyPath} is sha256:${fingerprint}, not the pinned sha256:${parsed.fingerprint}; ` +
            "not verifying against a key that is not the one you trusted",
        );
        process.exit(1);
      }
    } else if (embeddedFingerprints(bundle).has(fingerprint)) {
      if (!parsed.allowEmbeddedKey) {
        console.error(
          `the key at ${pubkeyPath} is the one embedded in ${bundlePath}. A bundle's own key proves ` +
            "nothing about who signed it, since anyone can re-sign a bundle and embed their own key.\n" +
            "Verify against the key the publisher gave you, ideally pinned with --fingerprint <sha256>, " +
            "or pass --allow-embedded-key to check only that the file is intact.",
        );
        process.exit(1);
      }
      integrityOnly = true;
    }
  }

  if (verifyBytes(bundle, sig, pubkey)) {
    const shown = fingerprint ? ` (key sha256:${fingerprint})` : "";
    if (integrityOnly) {
      console.log(
        `signature OK, integrity only: ${bundlePath} verifies under the key embedded in the bundle${shown}; ` +
          "signer not checked",
      );
    } else if (parsed.fingerprint !== undefined) {
      console.log(`signature OK: ${bundlePath} verifies under the pinned Ed25519 key${shown}`);
    } else {
      console.log(
        `signature OK: ${bundlePath} verifies under the supplied Ed25519 key${shown}; ` +
          "WARNING: --allow-unpinned, so the signer was not checked; confirm the key came from the publisher, or pin it with --fingerprint",
      );
    }
    return;
  }
  console.error(
    `signature verification FAILED — ${bundlePath} does not verify under ${pubkeyPath} ` +
      "(the file was modified, the signature belongs to different bytes, or the key is wrong)",
  );
  process.exit(1);
}
