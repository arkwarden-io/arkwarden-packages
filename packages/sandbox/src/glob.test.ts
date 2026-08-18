import { describe, expect, it } from "vitest";
import { globToRegex, isPathAllowed } from "./glob.ts";

describe("globToRegex", () => {
  it("matches **/*.tf at any depth", () => {
    const re = globToRegex("**/*.tf");
    expect(re.test("main.tf")).toBe(true);
    expect(re.test("modules/net/vpc.tf")).toBe(true);
    expect(re.test("main.tfvars")).toBe(false);
    expect(re.test("src/app.ts")).toBe(false);
  });

  it("matches a directory subtree with **", () => {
    const re = globToRegex("modules/**");
    expect(re.test("modules/net/vpc.tf")).toBe(true);
    expect(re.test("modules/x")).toBe(true);
    expect(re.test("other/x.tf")).toBe(false);
  });

  it("single * stays within a path segment", () => {
    const re = globToRegex("*.tf");
    expect(re.test("main.tf")).toBe(true);
    expect(re.test("modules/main.tf")).toBe(false);
  });

  it("`?` consumes exactly one non-separator character", () => {
    expect(globToRegex("?.tf").test("a.tf")).toBe(true);
    expect(globToRegex("?.tf").test(".tf")).toBe(false);
    expect(globToRegex("?.tf").test("ab.tf")).toBe(false);
  });
});

// Adversarial coverage for the hand-rolled glob compiler — it backs path
// allow-lists and protected-path deny-lists, so a regex-injection or a
// segment-crossing bypass here would defeat those guardrails.
describe("globToRegex (adversarial / injection)", () => {
  it("escapes regex metacharacters in the glob (no injection from the pattern)", () => {
    // `.` is a literal dot, not 'any char'
    expect(globToRegex("a.tf").test("axtf")).toBe(false);
    expect(globToRegex("a.tf").test("a.tf")).toBe(true);
    // anchors/alternation/group chars from the pattern are treated literally
    const re = globToRegex("a(b|c)$.tf");
    expect(re.test("a(b|c)$.tf")).toBe(true);
    expect(re.test("ab.tf")).toBe(false);
    // `+` is a literal plus, not a regex quantifier
    expect(globToRegex("a+.tf").test("a+.tf")).toBe(true);
    expect(globToRegex("a+.tf").test("aaaa.tf")).toBe(false);
  });

  it("is fully anchored — no partial-match bypass", () => {
    const re = globToRegex("*.tf");
    expect(re.test("main.tf.bak")).toBe(false);
    expect(re.test("evil/main.tf")).toBe(false);
    // a separator anywhere defeats a single-segment glob, so a slash-bearing
    // suffix can't be smuggled past the anchored pattern
    expect(re.test("main.tf/../etc/passwd")).toBe(false);
    expect(re.test("main.tf\n/etc/passwd")).toBe(false);
  });

  it("`*`/`?` never cross a path separator, blocking `../` traversal", () => {
    expect(isPathAllowed("../secret.tf", ["*.tf"])).toBe(false);
    // windows separator normalized, then rejected
    expect(isPathAllowed("..\\secret.tf", ["*.tf"])).toBe(false);
    expect(isPathAllowed("a/b.tf", ["*.tf"])).toBe(false);
    expect(globToRegex("?.tf").test("/.tf")).toBe(false);
  });

  it("`**` deliberately spans separators (documented power of the deny-list)", () => {
    // protected-paths rely on this: `prod/**` must catch nested files. The
    // safety of an allow-list against `..` does NOT come from `**` globs — it
    // comes from candidate paths being repo-relative, enforced by the caller.
    expect(isPathAllowed("prod/db/main.tf", ["prod/**"])).toBe(true);
    expect(isPathAllowed("prod/a/b/c/secret", ["prod/**"])).toBe(true);
    expect(isPathAllowed("staging/main.tf", ["prod/**"])).toBe(false);
  });
});

describe("isPathAllowed", () => {
  it("normalises a leading ./ and windows separators", () => {
    expect(isPathAllowed("./main.tf", ["*.tf"])).toBe(true);
    expect(isPathAllowed("modules\\net\\vpc.tf", ["**/*.tf"])).toBe(true);
  });

  it("is false for an empty glob list", () => {
    expect(isPathAllowed("main.tf", [])).toBe(false);
  });
});
