import { afterEach, describe, expect, it } from "vitest";
import {
  getSandboxHost,
  hostCredentialEnv,
  requireHostTempDir,
  resetSandboxHost,
  type SandboxHost,
  setSandboxHost,
} from "./host.ts";

const base: SandboxHost = {
  label: "test-host",
  tempDir: () => undefined,
  credentialEnv: { names: [], pointers: [] },
};

afterEach(() => resetSandboxHost());

describe("the sandbox host", () => {
  it("is nothing until one is set, and nothing again after a reset", () => {
    expect(() => getSandboxHost()).toThrow(
      "the sandbox has no host: call setSandboxHost before starting a sandboxed command",
    );
    setSandboxHost(base);
    expect(getSandboxHost()).toBe(base);
    resetSandboxHost();
    expect(() => getSandboxHost()).toThrow("the sandbox has no host");
  });

  it("is replaced by the next one set", () => {
    const next = { ...base, label: "other" };
    setSandboxHost(base);
    setSandboxHost(next);
    expect(getSandboxHost()).toBe(next);
  });
});

describe("the host's credential variables", () => {
  it("throw without a host", () => {
    expect(() => hostCredentialEnv()).toThrow("the sandbox has no host");
  });

  it("are the host's lists, copied when it is set, so a later change to them changes nothing", () => {
    const names = ["MY_TOOL_CLIENT_ID"];
    const pointers = ["MY_TOOL_TOKEN_FILE"];
    setSandboxHost({ ...base, credentialEnv: { names, pointers } });
    names.push("ADDED");
    pointers.length = 0;
    expect(hostCredentialEnv()).toEqual({
      names: ["MY_TOOL_CLIENT_ID"],
      pointers: ["MY_TOOL_TOKEN_FILE"],
    });
    expect(Object.isFrozen(hostCredentialEnv())).toBe(true);
    expect(Object.isFrozen(hostCredentialEnv().names)).toBe(true);
    expect(Object.isFrozen(hostCredentialEnv().pointers)).toBe(true);
  });

  it("are refused, and no host set, when either is not a list of names", () => {
    const bad: unknown[] = [
      undefined,
      {},
      { names: [] },
      { pointers: [] },
      { names: "A", pointers: [] },
      { names: [], pointers: [1] },
      { names: [null], pointers: [] },
    ];
    for (const credentialEnv of bad) {
      expect(
        () => setSandboxHost({ ...base, credentialEnv } as unknown as SandboxHost),
        JSON.stringify(credentialEnv),
      ).toThrow(
        /^the sandbox host's credentialEnv\.(names|pointers) is not a list of variable names$/,
      );
      expect(() => getSandboxHost()).toThrow("the sandbox has no host");
    }
  });
});

describe("requireHostTempDir", () => {
  it("throws without a host", () => {
    expect(() => requireHostTempDir()).toThrow("the sandbox has no host");
  });

  it("is the host's temp dir when it has one", () => {
    setSandboxHost({ ...base, tempDir: () => "/tmp/run" });
    expect(requireHostTempDir()).toBe("/tmp/run");
  });

  it("throws a generic error when the host has none, an empty string included", () => {
    setSandboxHost(base);
    expect(() => requireHostTempDir()).toThrow("the sandbox host has no temp dir for this run");
    setSandboxHost({ ...base, tempDir: () => "" });
    expect(() => requireHostTempDir()).toThrow("the sandbox host has no temp dir for this run");
  });

  it("asks the host's own requireTempDir first, its error included", () => {
    setSandboxHost({
      ...base,
      tempDir: () => "/tmp/ignored",
      requireTempDir: () => "/tmp/required",
    });
    expect(requireHostTempDir()).toBe("/tmp/required");
    setSandboxHost({
      ...base,
      tempDir: () => "/tmp/ignored",
      requireTempDir: () => {
        throw new Error("MY_TEMP_DIR is not set");
      },
    });
    expect(() => requireHostTempDir()).toThrow("MY_TEMP_DIR is not set");
  });
});
