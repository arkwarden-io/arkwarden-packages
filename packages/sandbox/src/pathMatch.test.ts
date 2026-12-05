import { describe, expect, it } from "vitest";
import { globToRegex } from "./glob.ts";
import { denyMatchesGlob } from "./pathMatch.ts";

const denies = (path: string, globs: string[]): boolean =>
  denyMatchesGlob(path, globs, globToRegex);

describe("denyMatchesGlob", () => {
  it("matches a path under a directory glob", () => {
    expect(denies("prod/main.tf", ["prod/**"])).toBe(true);
    expect(denies("modules/net/vpc.tf", ["prod/**"])).toBe(false);
  });

  it("does not read `prodx` as `prod`", () => {
    expect(denies("prodx/main.tf", ["prod/**"])).toBe(false);
  });

  it("ignores case in the path", () => {
    expect(denies("PROD/Main.tf", ["prod/**"])).toBe(true);
  });

  it("ignores case in the glob", () => {
    expect(denies("env/dev.tfvars", ["**/*.TFVARS"])).toBe(true);
    expect(denies("prod/main.tf", ["PROD/**"])).toBe(true);
  });

  it("denies when any one glob of several matches", () => {
    expect(denies("env/dev.tfvars", ["prod/**", "**/*.tfvars"])).toBe(true);
    expect(denies("main.tf", ["prod/**", "**/*.tfvars"])).toBe(false);
  });

  it("denies nothing for an empty list", () => {
    expect(denies("prod/main.tf", [])).toBe(false);
  });

  it("denies nothing for a list that is not an array", () => {
    expect(denies("prod/main.tf", "prod/**" as unknown as string[])).toBe(false);
  });
});
