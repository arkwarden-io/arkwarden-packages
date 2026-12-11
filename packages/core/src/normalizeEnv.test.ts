import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { normalizeEnv, sanitizeSecret } from "./normalizeEnv.ts";
import { _resetRegisteredSecrets, redactSecrets, withSecrets } from "./redact.ts";

/**
 * These tests pin the load-bearing invariants of secret sanitisation:
 *   - sensitive values are trimmed before downstream code reads them
 *   - whitespace-only values are NOT silently zeroed (leave env unchanged)
 *   - case normalisation still happens
 *   - every sanitised value reaches the host's masking sink
 *
 * The action's copy delegated masking to `@actions/core` and trusted it to work
 * as documented. Here masking is an injected function, so the contract that it
 * is CALLED is now pinned directly — which is the one thing the extraction could
 * plausibly have broken.
 */

describe("normalizeEnv: process.env state contract", () => {
  let originalEnv: NodeJS.ProcessEnv;

  beforeEach(() => {
    // normalizeEnv() iterates the entire process.env, so the test must
    // control it. snapshot + full wipe + restore is the cleanest isolation.
    originalEnv = { ...process.env };
    for (const k of Object.keys(process.env)) delete process.env[k];
  });

  afterEach(() => {
    for (const k of Object.keys(process.env)) delete process.env[k];
    Object.assign(process.env, originalEnv);
  });

  it("trims trailing newline from sensitive env vars", () => {
    process.env.ANTHROPIC_API_KEY = "sk-ant-secret-value\n";
    normalizeEnv();
    expect(process.env.ANTHROPIC_API_KEY).toBe("sk-ant-secret-value");
  });

  it("trims surrounding whitespace including \\r\\n and spaces", () => {
    process.env.OPENAI_API_KEY = "  sk-openai-value\r\n  ";
    normalizeEnv();
    expect(process.env.OPENAI_API_KEY).toBe("sk-openai-value");
  });

  it("leaves clean sensitive values untouched", () => {
    process.env.ANTHROPIC_API_KEY = "sk-ant-clean";
    normalizeEnv();
    expect(process.env.ANTHROPIC_API_KEY).toBe("sk-ant-clean");
  });

  it("ignores non-sensitive env vars", () => {
    process.env.NODE_ENV = "production\n";
    normalizeEnv();
    expect(process.env.NODE_ENV).toBe("production\n");
  });

  it.skipIf(process.platform === "win32")(
    "keeps the case of names that are not sensitive, as curl and npm read them",
    () => {
      process.env.http_proxy = "http://proxy.test:3128";
      process.env.no_proxy = "localhost";
      process.env.ImageOS = "ubuntu24";
      try {
        normalizeEnv();
        expect(process.env.http_proxy).toBe("http://proxy.test:3128");
        expect(process.env.no_proxy).toBe("localhost");
        expect(process.env.HTTP_PROXY).toBeUndefined();
        expect(process.env.ImageOS).toBe("ubuntu24");
      } finally {
        delete process.env.http_proxy;
        delete process.env.no_proxy;
        delete process.env.ImageOS;
      }
    },
  );

  // POSIX-only: Windows process.env is case-insensitive, so `anthropic_api_key`
  // and `ANTHROPIC_API_KEY` are the same key and the lower→UPPER canonicalisation
  // this asserts can't be observed. The behaviour ships and is exercised on Linux CI.
  it.skipIf(process.platform === "win32")("canonicalises case and trims the value", () => {
    process.env.anthropic_api_key = "sk-ant-lowercase\n";
    normalizeEnv();
    expect(process.env.ANTHROPIC_API_KEY).toBe("sk-ant-lowercase");
    expect(process.env.anthropic_api_key).toBeUndefined();
  });

  it("preserves whitespace-only values rather than silently zeroing them", () => {
    // contract: don't mutate when value is whitespace-only. caller sees the
    // misconfigured value verbatim and either fails clearly downstream or
    // logs a missing-key error.
    process.env.ANTHROPIC_API_KEY = "   \n  ";
    normalizeEnv();
    expect(process.env.ANTHROPIC_API_KEY).toBe("   \n  ");
  });

  it("preserves embedded newlines (the host's masker handles each line)", () => {
    // multi-line PEMs aren't used in practice, but if one slipped in via a
    // DB secret we don't want to silently mutate it. trim() only touches
    // the ends.
    process.env.ANTHROPIC_API_KEY = "line1\nline2";
    normalizeEnv();
    expect(process.env.ANTHROPIC_API_KEY).toBe("line1\nline2");
  });

  it("hands every sanitised sensitive value to the host's masking sink", () => {
    const maskSecret = vi.fn();
    process.env.ANTHROPIC_API_KEY = "sk-ant-secret\n";
    process.env.GITHUB_WORKSPACE = "/work";
    normalizeEnv({ maskSecret });
    // the TRIMMED value is what downstream tools print, so that is what must
    // be masked — masking the untrimmed original would miss every real leak.
    expect(maskSecret).toHaveBeenCalledWith("sk-ant-secret");
    expect(maskSecret).toHaveBeenCalledTimes(1); // non-sensitive names skipped
  });
});

describe("sanitizeSecret return value", () => {
  it("returns the trimmed value for a sensitive secret with trailing newline", () => {
    expect(sanitizeSecret("ANTHROPIC_API_KEY", "sk-ant-secret\n")).toBe("sk-ant-secret");
  });

  it("returns the value unchanged when no trimming is needed", () => {
    expect(sanitizeSecret("ANTHROPIC_API_KEY", "sk-ant-clean")).toBe("sk-ant-clean");
  });

  it("returns null for whitespace-only input so caller can skip injection", () => {
    expect(sanitizeSecret("ANTHROPIC_API_KEY", "   \n")).toBeNull();
  });

  it("does not mask a whitespace-only value — there is nothing to mask", () => {
    const maskSecret = vi.fn();
    expect(sanitizeSecret("ANTHROPIC_API_KEY", "   \n", { maskSecret })).toBeNull();
    expect(maskSecret).not.toHaveBeenCalled();
  });
});

describe("sanitizeSecret: default mask", () => {
  afterEach(() => {
    _resetRegisteredSecrets();
  });

  it("masks for the enclosing withSecrets scope only, so a long-lived host keeps nothing per run", async () => {
    await withSecrets([], () => {
      sanitizeSecret("TENANT_TOKEN", " per-run-tenant-token \n");
      expect(redactSecrets("saw per-run-tenant-token")).toBe("saw ***");
    });
    expect(redactSecrets("saw per-run-tenant-token")).toBe("saw per-run-tenant-token");
  });

  it("masks for the life of the process when no scope is open", () => {
    sanitizeSecret("STARTUP_TOKEN", "startup-process-token");
    expect(redactSecrets("startup-process-token")).toBe("***");
  });
});
