import { afterEach, describe, expect, it } from "vitest";
import {
  getSandboxHost,
  requireHostTempDir,
  resetSandboxHost,
  type SandboxHost,
  setSandboxHost,
} from "./host.ts";

const base: SandboxHost = {
  label: "test-host",
  tempDir: () => undefined,
  credentialHideCommands: () => "",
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
