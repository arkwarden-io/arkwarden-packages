import { describe, expect, it } from "vitest";
import { getDevDependencyVersion } from "./version.ts";

describe("getDevDependencyVersion", () => {
  it("returns an exactly-pinned version", () => {
    const manifest = { devDependencies: { typescript: "7.0.2", semver: "7.8.5" } };
    expect(getDevDependencyVersion(manifest, "typescript")).toBe("7.0.2");
  });

  it("returns the canonical form of a version written with a prefix or padding", () => {
    expect(getDevDependencyVersion({ devDependencies: { tsx: "v4.19.0" } }, "tsx")).toBe("4.19.0");
    expect(getDevDependencyVersion({ devDependencies: { tsx: " 4.19.0 " } }, "tsx")).toBe("4.19.0");
  });

  it("rejects an entry that is not a string", () => {
    const manifest = { devDependencies: { tsx: 5 } } as never;
    expect(() => getDevDependencyVersion(manifest, "tsx")).toThrow(/must be a pinned version/);
  });

  it("rejects a RANGE, not just a missing entry", () => {
    // the call sites provision a toolchain binary at this version; a range there
    // means "whatever the registry felt like today", which is the whole reason
    // this helper exists rather than a plain property read.
    const manifest = { devDependencies: { vitest: "^4.1.10" } };
    expect(() => getDevDependencyVersion(manifest, "vitest")).toThrow(/must be a pinned version/);
    expect(() => getDevDependencyVersion(manifest, "vitest")).toThrow(/\^4\.1\.10/);
  });

  it("throws when the dependency or the whole block is absent", () => {
    expect(() => getDevDependencyVersion({ devDependencies: {} }, "nope")).toThrow(
      /"nope" must be a pinned version/,
    );
    expect(() => getDevDependencyVersion({}, "nope")).toThrow(/must be a pinned version/);
  });

  it("reads the CALLER's manifest, so a consumer's pins are what get reported", () => {
    // the action's copy imported its own package.json; a shared package must
    // not, or every consumer would resolve this package's pins instead of theirs.
    const consumerA = { devDependencies: { esbuild: "0.28.2" } };
    const consumerB = { devDependencies: { esbuild: "0.27.0" } };
    expect(getDevDependencyVersion(consumerA, "esbuild")).toBe("0.28.2");
    expect(getDevDependencyVersion(consumerB, "esbuild")).toBe("0.27.0");
  });
});
