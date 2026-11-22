import { describe, expect, it } from "vitest";
import { globToRegex, isPathAllowed, isPathDenied, validateGlob } from "./glob.ts";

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

  it("gives the same answers when the same globs are checked again", () => {
    const globs = ["modules/**", "*.tfvars"];
    for (let round = 0; round < 3; round++) {
      expect(isPathAllowed("modules/net/vpc.tf", globs)).toBe(true);
      expect(isPathAllowed("prod.tfvars", globs)).toBe(true);
      expect(isPathAllowed("prod/main.tf", globs)).toBe(false);
      expect(isPathDenied("MODULES/net/vpc.tf", globs)).toBe(true);
    }
  });
});

describe("`**` and a name with a line break in it", () => {
  const names = ["prod/evil\n.tf", "prod/evil\r.tf", "prod/evil\u2028.tf", "prod/evil\u2029.tf"];

  it("matches a newline, a carriage return and the Unicode line separators", () => {
    for (const name of names) {
      expect(isPathAllowed(name, ["prod/**"])).toBe(true);
      expect(isPathAllowed(name, ["**/*.tf"])).toBe(true);
      expect(isPathAllowed(name, ["**"])).toBe(true);
      expect(isPathAllowed(`a/secrets/${name}`, ["**/secrets/**"])).toBe(true);
    }
  });

  it("still keeps a single `*` inside one segment", () => {
    expect(isPathAllowed("prod/a\nb/c.tf", ["prod/*/c.tf"])).toBe(true);
    expect(isPathAllowed("prod/a/\nb/c.tf", ["prod/*/c.tf"])).toBe(false);
  });
});

describe("`..` segments and case", () => {
  it("folds `..` and `.` segments before matching", () => {
    expect(isPathAllowed("modules/../prod/main.tf", ["prod/**"])).toBe(true);
    expect(isPathAllowed("modules/../prod/main.tf", ["modules/**"])).toBe(false);
    expect(isPathAllowed("a/./b/../../prod/x.tf", ["prod/**"])).toBe(true);
  });

  it("never lets `..` pop the root or an empty segment (`/../x`, `a//../b`, `../x`)", () => {
    // `/../x` is `/x` on a real file system, an absolute path, not the relative `x`
    expect(isPathAllowed("/../x", ["x"])).toBe(false);
    expect(isPathAllowed("/../x", ["**/x"])).toBe(false);
    expect(isPathAllowed("/../x", ["**"])).toBe(false);
    expect(isPathDenied("/../x", ["**"])).toBe(false);
    // `a//../b` is `b`: the empty segment is dropped, `..` removes `a`
    expect(isPathAllowed("a//../b", ["b"])).toBe(true);
    expect(isPathAllowed("a//../b", ["a/b"])).toBe(false);
    // a relative path that climbs out of its root matches nothing, even `**`
    expect(isPathAllowed("../x", ["x"])).toBe(false);
    expect(isPathAllowed("../x", ["**"])).toBe(false);
    expect(isPathAllowed("a/../../x", ["**/x"])).toBe(false);
    expect(isPathAllowed("..\\x", ["**"])).toBe(false);
    expect(isPathDenied("../prod/main.tf", ["**"])).toBe(false);
  });

  it("collapses empty segments and keeps an absolute path absolute", () => {
    expect(isPathAllowed("prod//main.tf", ["prod/*"])).toBe(true);
    expect(isPathAllowed("/prod/main.tf", ["prod/**"])).toBe(false);
    expect(isPathAllowed("/prod/main.tf", ["/prod/**"])).toBe(true);
  });

  it("keeps a leading `..` so an escape matches no repo-relative glob", () => {
    expect(isPathAllowed("../prod/main.tf", ["prod/**"])).toBe(false);
    expect(isPathAllowed("a/../../prod/main.tf", ["prod/**"])).toBe(false);
  });

  it("isPathDenied matches a case variant that isPathAllowed does not", () => {
    expect(isPathAllowed("PROD/main.tf", ["prod/**"])).toBe(false);
    expect(isPathDenied("PROD/main.tf", ["prod/**"])).toBe(true);
    expect(isPathDenied("Prod/Evil\n.tf", ["prod/**"])).toBe(true);
    expect(isPathDenied("staging/main.tf", ["prod/**"])).toBe(false);
    expect(isPathDenied("main.tf", [])).toBe(false);
  });
});

describe("validateGlob", () => {
  it("flags the forms that are matched literally here", () => {
    expect(validateGlob("*.{tf,tfvars}")).toMatch(/braces/);
    expect(validateGlob("[env].tf")).toMatch(/brackets/);
    expect(validateGlob("!x.tf")).toMatch(/negation/);
    expect(validateGlob("prod/")).toMatch(/ends in/);
    expect(validateGlob("prod")).toMatch(/no wildcard/);
    expect(validateGlob("")).toMatch(/empty/);
  });

  it("accepts the supported forms", () => {
    for (const glob of [
      "prod/**",
      "**/*.tf",
      "*.tfvars",
      "env?.tf",
      "main.tf",
      "modules/net/vpc.tf",
    ]) {
      expect(validateGlob(glob), glob).toBeNull();
    }
  });

  it("accepts well-known extensionless files as exact protected paths", () => {
    for (const glob of [
      "Dockerfile",
      "Makefile",
      "LICENSE",
      ".github/CODEOWNERS",
      "svc/api/Dockerfile",
    ]) {
      expect(validateGlob(glob), glob).toBeNull();
    }
    // a name that is not a known file is still read as a directory without its slash
    expect(validateGlob("infra")).toMatch(/no wildcard/);
    expect(validateGlob("docker")).toMatch(/no wildcard/);
  });
});

describe("globToRegex on a hostile glob", () => {
  // Each of these took a backtracking engine hundreds of milliseconds on a path of
  // a few dozen characters, and grows with every wildcard and character.
  const slow = (glob: string, path: string): number => {
    const re = globToRegex(glob);
    const t0 = performance.now();
    const hit = re.test(path);
    const ms = performance.now() - t0;
    expect(hit).toBe(false);
    return ms;
  };

  it("matches a run of `**/` in linear time", () => {
    const path = `${"a/".repeat(40)}y`;
    expect(slow(`${"**/".repeat(8)}x`, path)).toBeLessThan(50);
    expect(slow(`${"**/".repeat(40)}x`, `${"a/".repeat(2000)}y`)).toBeLessThan(500);
  });

  it("matches many `*` between literals in linear time", () => {
    expect(slow(`${"*a".repeat(6)}*b`, "a".repeat(40))).toBeLessThan(50);
    expect(slow(`${"*a".repeat(30)}*b`, "a".repeat(3000))).toBeLessThan(500);
  });

  it("matches mixed `**` and `*` in linear time", () => {
    expect(slow(`${"**a*".repeat(10)}b`, "a".repeat(2000))).toBeLessThan(500);
  });

  it("hands an ordinary glob to the native engine and keeps the walk for the rest", () => {
    const native = (glob: string) => Object.getPrototypeOf(globToRegex(glob)) === RegExp.prototype;
    for (const glob of [
      "**/*.tf",
      "modules/**",
      "*.tfvars",
      "src/*/*.ts",
      "**/prod/**",
      "**/.git/config",
      "a/**/b*/c?",
      "a*b**",
      "plain/path.txt",
    ]) {
      expect(native(glob), glob).toBe(true);
    }
    for (const glob of ["**/**/x", "a/**/b/**/c", "*a*b", "**/*a*b", "a**b*c", "**a/**/b"]) {
      expect(native(glob), glob).toBe(false);
    }
  });

  it("matches an ordinary glob against a very long path in linear time", () => {
    const deep = `${"a/".repeat(300_000)}y`;
    expect(slow("**/*.tf", deep)).toBeLessThan(500);
    expect(slow("**/a*/b", deep)).toBeLessThan(500);
    expect(slow("**/prod/**", deep)).toBeLessThan(500);
    expect(slow("*a", "a".repeat(600_000).concat("/"))).toBeLessThan(500);
  });

  it("still answers a long path that does match", () => {
    expect(globToRegex(`${"*a".repeat(30)}*b`).test(`${"a".repeat(3000)}b`)).toBe(true);
    expect(globToRegex("**/**/**/x").test("a/b/c/x")).toBe(true);
  });

  it("reads strings only and keeps no state between calls", () => {
    const re = globToRegex("a*/b");
    expect(re.test("ax/b")).toBe(true);
    expect(re.test("ax/b")).toBe(true);
    expect(re.test("ax/c")).toBe(false);
    expect(re.test("ax/b")).toBe(true);
    expect(globToRegex("").test("")).toBe(true);
    expect(globToRegex("").test("a")).toBe(false);
  });
});
