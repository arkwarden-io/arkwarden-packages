import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadSigningKey, signatureMetadata, signBytes } from "./signing.ts";
import { runVerifyEvidenceCli } from "./verifyEvidence.ts";

let logSpy: ReturnType<typeof vi.spyOn>;
let errorSpy: ReturnType<typeof vi.spyOn>;
let exitSpy: ReturnType<typeof vi.spyOn>;

// The product-facing strings are parameters now; these are the action's values.
const cli = {
  prog: "infraweaver",
  command: "verify-evidence",
  productName: "Infraweaver",
  exampleArtifact: "compliance/infraweaver-evidence.json",
};

beforeEach(() => {
  logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
  errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  exitSpy = vi.spyOn(process, "exit").mockImplementation(((code?: number) => {
    throw new Error(`process.exit:${code}`);
  }) as never);
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** write a signed bundle + sig + pubkey into a temp dir; returns the paths. */
function signedFixture(opts: { embedKey?: boolean } = {}): {
  bundle: string;
  sig: string;
  pubkey: string;
  dir: string;
  fingerprint: string;
} {
  const dir = mkdtempSync(join(tmpdir(), "infraweaver-verify-"));
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  const key = loadSigningKey(Buffer.from(pem).toString("base64"))!;
  const bytes = opts.embedKey
    ? `${JSON.stringify({
        schema: "infraweaver-evidence/v0.2",
        signature: signatureMetadata(key, "infraweaver-evidence.json.sig"),
      })}\n`
    : `{"schema":"infraweaver-evidence/v0.2","posture":"needs-attention"}\n`;
  const bundle = join(dir, "infraweaver-evidence.json");
  const sig = `${bundle}.sig`;
  const pubkey = join(dir, "signer.pub.pem");
  writeFileSync(bundle, bytes);
  writeFileSync(sig, `${signBytes(bytes, key)}\n`);
  writeFileSync(pubkey, publicKey.export({ type: "spki", format: "pem" }).toString());
  return { bundle, sig, pubkey, dir, fingerprint: key.fingerprint };
}

describe("runVerifyEvidenceCli", () => {
  it("verifies a signed bundle and reports the key fingerprint", async () => {
    const f = signedFixture();
    await runVerifyEvidenceCli({ ...cli, args: [f.bundle, f.sig, f.pubkey] });
    const out = logSpy.mock.calls.map((c: unknown[]) => c.join(" ")).join("\n");
    expect(out).toContain("signature OK");
    expect(out).toMatch(/key sha256:[0-9a-f]{64}/);
    expect(exitSpy).not.toHaveBeenCalled();
  });

  it("refuses the key embedded in the bundle unless explicitly allowed", async () => {
    const f = signedFixture({ embedKey: true });
    await expect(
      runVerifyEvidenceCli({ ...cli, args: [f.bundle, f.sig, f.pubkey] }),
    ).rejects.toThrow("process.exit:1");
    expect(errorSpy.mock.calls.join("\n")).toContain("embedded in");
    expect(logSpy).not.toHaveBeenCalled();
  });

  it("reports an embedded key it was told to accept as integrity only", async () => {
    const f = signedFixture({ embedKey: true });
    await runVerifyEvidenceCli({
      ...cli,
      args: [f.bundle, f.sig, f.pubkey, "--allow-embedded-key"],
    });
    const out = logSpy.mock.calls.map((c: unknown[]) => c.join(" ")).join("\n");
    expect(out).toContain("integrity only");
    expect(out).toContain("signer not checked");
  });

  it("accepts a key that matches the pinned fingerprint, even when the bundle embeds it", async () => {
    const f = signedFixture({ embedKey: true });
    await runVerifyEvidenceCli({
      ...cli,
      args: [f.bundle, f.sig, f.pubkey, "--fingerprint", `sha256:${f.fingerprint.toUpperCase()}`],
    });
    const out = logSpy.mock.calls.map((c: unknown[]) => c.join(" ")).join("\n");
    expect(out).toContain("pinned Ed25519 key");
    expect(out).not.toContain("integrity only");
  });

  it("fails when the key is not the pinned one", async () => {
    const f = signedFixture();
    await expect(
      runVerifyEvidenceCli({
        ...cli,
        args: [f.bundle, f.sig, f.pubkey, `--fingerprint=${"0".repeat(64)}`],
      }),
    ).rejects.toThrow("process.exit:1");
    expect(errorSpy.mock.calls.join("\n")).toContain("not the pinned");
  });

  it("does not accept a bundle re-signed with the attacker's own embedded key under a pin", async () => {
    const real = signedFixture();
    const forged = signedFixture({ embedKey: true });
    await expect(
      runVerifyEvidenceCli({
        ...cli,
        args: [forged.bundle, forged.sig, forged.pubkey, "--fingerprint", real.fingerprint],
      }),
    ).rejects.toThrow("process.exit:1");
  });

  it("asks for a sha256 after --fingerprint and rejects options it does not know", async () => {
    const f = signedFixture();
    await expect(
      runVerifyEvidenceCli({ ...cli, args: [f.bundle, f.sig, f.pubkey, "--fingerprint", "abc"] }),
    ).rejects.toThrow("process.exit:1");
    await expect(
      runVerifyEvidenceCli({ ...cli, args: [f.bundle, f.sig, f.pubkey, "--insecure"] }),
    ).rejects.toThrow("process.exit:1");
    expect(errorSpy.mock.calls.join("\n")).toContain("unknown option --insecure");
  });

  it("tells the auditor not to take the key from the bundle", async () => {
    await runVerifyEvidenceCli({ ...cli, args: ["--help"] });
    const out = logSpy.mock.calls.map((c: unknown[]) => c.join(" ")).join("\n");
    expect(out).toContain("--fingerprint");
    expect(out).toContain("NOT copied from the bundle");
    expect(out).not.toContain("also embedded");
  });

  it("fails (exit 1) when the bundle bytes were modified after signing", async () => {
    const f = signedFixture();
    writeFileSync(f.bundle, `{"schema":"infraweaver-evidence/v0.2","posture":"clean"}\n`);
    await expect(
      runVerifyEvidenceCli({ ...cli, args: [f.bundle, f.sig, f.pubkey] }),
    ).rejects.toThrow("process.exit:1");
    expect(errorSpy.mock.calls.join("\n")).toContain("FAILED");
  });

  it("fails (exit 1) with usage when arguments are missing", async () => {
    await expect(runVerifyEvidenceCli({ ...cli, args: ["only-one"] })).rejects.toThrow(
      "process.exit:1",
    );
    expect(errorSpy.mock.calls.join("\n")).toContain("usage: infraweaver verify-evidence");
  });

  it("prints usage on --help without verifying anything", async () => {
    await runVerifyEvidenceCli({ ...cli, args: ["--help"] });
    expect(logSpy.mock.calls.join("\n")).toContain("usage: infraweaver verify-evidence");
    expect(exitSpy).not.toHaveBeenCalled();
  });

  it("renders usage for a standalone verifier with no subcommand", async () => {
    // the MIT verifier ships as its own binary, so the subcommand is optional —
    // omitting it must not leave a double space or a stray word in the usage line.
    await runVerifyEvidenceCli({
      args: ["--help"],
      prog: "verify-evidence",
      productName: "Infraweaver",
      exampleArtifact: "compliance/infraweaver-evidence.json",
    });
    const out = logSpy.mock.calls.map((c: unknown[]) => c.join(" ")).join("\n");
    expect(out).toContain("usage: verify-evidence <bundle> <sig> <pubkey>");
    expect(out).toContain("compliance/infraweaver-evidence.json");
  });
});
