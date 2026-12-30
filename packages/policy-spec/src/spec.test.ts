import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { CROSSWALK_THEMES } from "@arkwarden/crosswalk/themes";
import { SEVERITIES } from "@arkwarden/report-contract/enums";
import { describe, expect, it } from "vitest";
import {
  authoredRuleId,
  buildFixtures,
  evaluateSpec,
  MAX_MATCH_SUBJECT,
  nestValue,
  POLICY_OPERATORS,
  type PolicyRuleSpec,
  rejectUnsafePattern,
  resolvePath,
  selfTestSpec,
  validateSpec,
  valueSatisfies,
} from "./spec.ts";

/**
 * This package replaces the only cross-repo pair that mirrored LOGIC, so the
 * first thing it must prove is that it satisfies the specification both
 * implementations were pinned by. `contracts/policy-rule-selftest.json` is
 * hand-authored and IS the spec, not an emitted artifact — so it is the right
 * thing to assert against.
 */
const SIBLING_FIXTURES = [
  "../../../../arkwarden-refactor/contracts/policy-rule-selftest.json",
  "../../../../arkwarden-cloud/contracts/policy-rule-selftest.json",
].map((p) => fileURLToPath(new URL(p, import.meta.url)));

type Contract = {
  version: number;
  cases: Array<{
    name: string;
    spec: PolicyRuleSpec;
    valid: boolean;
    errorContains?: string;
    selfTest?: { passed: boolean; deniesSomething: boolean };
    evaluate?: Array<{ values: unknown; violates: boolean }>;
  }>;
};

const contracts = SIBLING_FIXTURES.filter(existsSync).map(
  (p) => [p, JSON.parse(readFileSync(p, "utf8")) as Contract] as const,
);

/** Set by the CI job that checks every sibling out (see ADOPTION_SIBLINGS_REQUIRED in core's adoption guard): a missing fixture is then a failure, not a skip. */
const siblingsRequired = ["1", "true"].includes(process.env.ADOPTION_SIBLINGS_REQUIRED ?? "");

describe("the cross-repo specification", () => {
  it.runIf(siblingsRequired)("has every sibling fixture checked out", () => {
    expect(
      SIBLING_FIXTURES.filter((p) => !existsSync(p)),
      "ADOPTION_SIBLINGS_REQUIRED is set but these fixtures are missing: fix the checkout step rather than unset the flag",
    ).toEqual([]);
  });

  // Skipped rather than failed when neither sibling is checked out — this package
  // builds standalone in its own CI. The case-count assertion stops a truncated
  // fixture from passing everything vacuously, which would be a poor joke in a
  // module about vacuous rules.
  it.skipIf(contracts.length === 0)("reads a contract with cases", () => {
    for (const [path, c] of contracts) {
      expect(c.version, path).toBe(1);
      expect(c.cases.length, path).toBeGreaterThanOrEqual(12);
    }
  });

  it.skipIf(contracts.length === 0)("agrees on validity for every pinned case", () => {
    for (const [path, c] of contracts) {
      for (const k of c.cases) {
        const errs = validateSpec(k.spec);
        expect(errs.length === 0, `${path}: ${k.name} — ${errs.join("; ")}`).toBe(k.valid);
        if (k.errorContains) {
          expect(errs.join(" | "), `${path}: ${k.name}`).toContain(k.errorContains);
        }
      }
    }
  });

  it.skipIf(contracts.length === 0)("agrees on every self-test verdict", () => {
    for (const [path, c] of contracts) {
      for (const k of c.cases) {
        if (!k.selfTest) continue;
        const report = selfTestSpec(k.spec);
        expect(report.passed, `${path}: ${k.name} passed`).toBe(k.selfTest.passed);
        expect(report.denies_something, `${path}: ${k.name} denies_something`).toBe(
          k.selfTest.deniesSomething,
        );
      }
    }
  });

  it.skipIf(contracts.length === 0)("agrees on every pinned evaluation", () => {
    for (const [path, c] of contracts) {
      for (const k of c.cases) {
        for (const [i, ev] of (k.evaluate ?? []).entries()) {
          expect(
            evaluateSpec(k.spec, ev.values).violates,
            `${path}: ${k.name} evaluate[${i}]`,
          ).toBe(ev.violates);
        }
      }
    }
  });
});

const base: PolicyRuleSpec = {
  id: "s3-sse-aes256",
  title: "S3 buckets must use AES256",
  source_requirement: "All object storage shall be encrypted at rest.",
  resource_type: "aws_s3_bucket",
  attribute: "sse.algorithm",
  operator: "equals",
  value: "AES256",
  when_absent: "violation",
  severity: "high",
  theme: "encryption-at-rest",
  message: "Set the algorithm to AES256.",
};

describe("attribute paths", () => {
  it("accepts a user-chosen map key after the first segment — tags.Owner, tags.cost-center", () => {
    for (const attribute of ["tags.Owner", "tags.cost-center", "tags.CostCenter_2"]) {
      expect(validateSpec({ ...base, attribute }), attribute).toEqual([]);
    }
  });

  it("still requires a snake_case Terraform name first, and no empty or dotted-away segment", () => {
    for (const attribute of ["Tags.owner", "tags.", "tags..owner", "tags.-owner", "tags.a/b"]) {
      expect(validateSpec({ ...base, attribute }).join(" "), attribute).toContain(
        "is not a dotted attribute path",
      );
    }
  });

  it("evaluates a case-sensitive map key exactly as written", () => {
    const { value: _value, ...rest } = base;
    const spec: PolicyRuleSpec = { ...rest, attribute: "tags.Owner", operator: "non_empty" };
    expect(evaluateSpec(spec, { tags: { Owner: "platform" } }).violates).toBe(false);
    expect(evaluateSpec(spec, { tags: { owner: "platform" } }).violates).toBe(true);
    expect(selfTestSpec(spec).passed).toBe(true);
  });
});

describe("fields the evaluator would otherwise read loosely", () => {
  it("requires when_absent — an unset one would decide 'compliant' by omission", () => {
    const { when_absent: _omit, ...rest } = base;
    expect(validateSpec(rest as PolicyRuleSpec).join(" ")).toContain("when_absent");
  });

  it("returns an error, not a throw, for a non-string title, message or source_requirement", () => {
    for (const field of ["title", "message", "source_requirement"] as const) {
      for (const bad of [5, {}, ["x"], null]) {
        const spec = { ...base, [field]: bad } as unknown as PolicyRuleSpec;
        let errs: string[] = [];
        expect(
          () => {
            errs = validateSpec(spec);
          },
          `${field}=${JSON.stringify(bad)}`,
        ).not.toThrow();
        expect(errs.join(" ")).toContain(field);
      }
    }
  });

  it("evicts old compiled patterns instead of growing without bound", () => {
    // 600 distinct, safe patterns: the cache is bounded, and every one still evaluates
    for (let i = 0; i < 600; i++) {
      const spec = { ...base, operator: "matches", value: `^pattern-${i}$` } as PolicyRuleSpec;
      expect(valueSatisfies(spec, `pattern-${i}`)).toBe(true);
    }
  });

  it("requires scalar list elements for in / not_in", () => {
    const spec = {
      ...base,
      operator: "not_in",
      value: [{ nested: true }],
    } as unknown as PolicyRuleSpec;
    expect(validateSpec(spec).join(" ")).toContain("list of strings, numbers or booleans");
  });
});

describe("scalar operands for equals / not_equals", () => {
  it("accepts a string, a number and a boolean", () => {
    for (const operator of ["equals", "not_equals"] as const) {
      for (const value of ["AES256", 7, true, false, 0, ""]) {
        expect(validateSpec({ ...base, operator, value }), `${operator} ${String(value)}`).toEqual(
          [],
        );
      }
    }
  });

  it("rejects an object or null, which the in-process check and the emitted Rego would compare differently", () => {
    for (const operator of ["equals", "not_equals"] as const) {
      for (const value of [{ a: 1 }, null]) {
        const errs = validateSpec({ ...base, operator, value } as unknown as PolicyRuleSpec);
        expect(errs.join(" "), `${operator} ${JSON.stringify(value)}`).toContain(
          "needs a string, number or boolean value",
        );
      }
    }
  });
});

describe("string fields that reach a regex", () => {
  it("rejects an id, resource_type or attribute that is not a string, instead of stringifying it", () => {
    for (const field of ["id", "resource_type", "attribute"] as const) {
      const sample = { id: ["a-b"], resource_type: ["aws_x"], attribute: ["a_b"] }[field];
      for (const value of [sample, 5, null, { toString: () => base[field] }]) {
        const errs = validateSpec({ ...base, [field]: value } as unknown as PolicyRuleSpec);
        expect(errs.length, `${field} ${JSON.stringify(value)}`).toBeGreaterThan(0);
      }
    }
  });

  it("returns errors without throwing for a non-string attribute, and the self-test is never reached", () => {
    const spec = { ...base, attribute: ["acl"] } as unknown as PolicyRuleSpec;
    expect(() => validateSpec(spec)).not.toThrow();
    expect(validateSpec(spec).join(" ")).toContain("is not a dotted attribute path");
  });
});

describe("vocabularies come from the shared packages", () => {
  it("accepts every crosswalk theme", () => {
    for (const theme of CROSSWALK_THEMES) {
      expect(validateSpec({ ...base, theme }), theme).toEqual([]);
    }
  });

  it("names the valid themes when one is wrong, so the author can pick", () => {
    const errs = validateSpec({ ...base, theme: "encryption" }).join(" ");
    expect(errs).toContain("is not a crosswalk theme");
    for (const theme of CROSSWALK_THEMES) expect(errs).toContain(theme);
  });

  it("accepts every report-wire severity", () => {
    for (const severity of SEVERITIES) {
      expect(validateSpec({ ...base, severity }), severity).toEqual([]);
    }
  });

  it("refuses a severity outside the wire vocabulary", () => {
    expect(validateSpec({ ...base, severity: "urgent" as never }).join(" ")).toContain(
      "is not a severity",
    );
  });
});

/** `base` without its operand, for the operators that take none. */
function noOperand(over: Partial<PolicyRuleSpec>): PolicyRuleSpec {
  const { value: _value, ...rest } = base;
  return { ...rest, ...over } as PolicyRuleSpec;
}

describe("the vacuity refusal — the reason this module exists", () => {
  it("passes a rule that denies at least one of its own fixtures", () => {
    const report = selfTestSpec(base);
    expect(report.passed).toBe(true);
    expect(report.denies_something).toBe(true);
  });

  it("fails a rule that can never fire", () => {
    // `present` with when_absent=compliant is satisfied both ways: the attribute
    // is either there (present → satisfied) or missing (compliant). Nothing
    // denies, so the rule reads as enforced and enforces nothing.
    const report = selfTestSpec({
      ...base,
      operator: "present",
      when_absent: "compliant",
    });
    expect(report.denies_something).toBe(false);
    expect(report.passed).toBe(false);
  });
});

describe("ReDoS refusal on `matches`", () => {
  it("refuses a quantifier nested in a repeated group", () => {
    for (const p of ["(a+)+$", "(a*)*", "(a|aa)+", "(\\w+\\s?)+"]) {
      expect(rejectUnsafePattern(p), p).not.toBeNull();
    }
  });

  it("refuses a repeated group nested inside another group", () => {
    // a flat scan of the source cannot follow these
    for (const p of [
      "((a+))+$",
      "((a)+)+$",
      "(?:(?:a|b)+c)*",
      "(x(a*))*",
      "(ab){2,}",
      "(ab){2,5}",
    ]) {
      expect(rejectUnsafePattern(p), p).not.toBeNull();
    }
  });

  it("accepts ordinary patterns", () => {
    for (const p of [
      "^AES256$",
      "^arn:aws:[a-z0-9-]+",
      "\\d{3}",
      "^acme-(dev|stage|prod)-[a-z0-9]{2,8}$",
      "^(?<env>dev|prod)-\\w+$",
      "^[\\w.-]+@[\\w.-]+\\.[a-z]{2,}$",
      "^(a|b){3}$",
      "^\\x41\\/\\.$",
    ]) {
      expect(rejectUnsafePattern(p), p).toBeNull();
    }
  });

  it("refuses a group repeated more than once over an unbounded quantifier", () => {
    // `^(.*a){12}$` took 11 s on 31 characters; the count hides the nesting from a star check
    for (const p of ["^(.*a){12}$", "^((a+)b){2}$", "^(.*a){2,5}$"]) {
      expect(rejectUnsafePattern(p), p).not.toBeNull();
    }
  });

  it("accepts a repeated group that can only be matched one way", () => {
    // nested repeats that are linear in RE2: each pass is cut off at a character the repeat
    // cannot match, or the alternatives start with different characters
    for (const p of [
      "^[a-z]+(-[a-z]+)*$",
      "^([a-z0-9-]+\\.)+[a-z]{2,}$",
      "^(?:[a-z0-9]+-)*[a-z0-9]+$",
      "^[a-z]{2,}(?:_[a-z]{2,})*$",
      "(a|b)+",
      "^(dev|stage|prod)+$",
      "^(\\d+x){3}$",
      "^(?:\\w+-){4}$",
      "^(-[a-z]+){2,5}$",
    ]) {
      expect(rejectUnsafePattern(p), p).toBeNull();
    }
  });

  it("still refuses a repeated group with no fixed edge for the repeat to stop at", () => {
    for (const p of [
      "(a+)+$",
      "^(.*a){12}$",
      "^(a|a)+$",
      "^(a|ab)+$",
      "^(a+a)+$", // the repeat can match the `a` that ends each pass
      "^(a+-?)+$",
      "^(-a*a*)*$", // two ways to split each pass, and they multiply
      "^(.-a+)+$", // a class at the edge is not a fixed character
      "^(\\s[a-z]+)*$",
      "^(-[a-z]+(-[a-z]+)*)*$", // a group inside the group
      "^(?<w>-[a-z]+)*$", // a group kind whose body is not read
      "^(-[a-z]+$)*$",
    ]) {
      expect(rejectUnsafePattern(p), p).not.toBeNull();
    }
  });

  // a wall-clock ceiling: a loaded runner can miss it once, a regression misses it every time
  it("runs the accepted shapes in linear time on a hostile subject", { retry: 2 }, () => {
    // what the structural rule lets through must not be slow: no match at the very end
    // of a long value, the input that makes `(a+)+$` take years
    const cases: [string, string][] = [
      ["^[a-z]+(-[a-z]+)*$", `${"ab-".repeat(1300)}!`],
      ["^([a-z0-9-]+\\.)+[a-z]{2,}$", `${"ab.".repeat(1300)}!`],
      ["^(a|b)+$", `${"ab".repeat(1900)}!`],
    ];
    for (const [pattern, subject] of cases) {
      expect(rejectUnsafePattern(pattern), pattern).toBeNull();
      const spec: PolicyRuleSpec = { ...base, operator: "matches", value: pattern };
      const started = performance.now();
      expect(valueSatisfies(spec, subject)).toBe(false);
      expect(performance.now() - started, pattern).toBeLessThan(100);
    }
  });

  it("still accepts counted groups with a bounded body and an optional group around a repeat", () => {
    for (const p of ["^(\\d{1,3}\\.){3}\\d{1,3}$", "^(ab){3}$", "^(-[a-z]+)?$", "^(a|b){3}$"]) {
      expect(rejectUnsafePattern(p), p).toBeNull();
    }
  });

  describe("time budget", () => {
    // Accepted by the structural check on purpose: no group, so no nesting for it to see.
    // Only the budget stops these, and it has to do so inside a fraction of a second.
    const slow: [string, string][] = [
      ["^.*.*.*.*x$", "a".repeat(MAX_MATCH_SUBJECT)],
      [".*.*.*.*.*.*y", "a".repeat(MAX_MATCH_SUBJECT)],
      ["(\\d+)(\\d+)(\\d+)(\\d+)x", "1".repeat(MAX_MATCH_SUBJECT)],
    ];

    for (const [pattern, subject] of slow) {
      it(`stops ${pattern.slice(0, 24)} within the budget and treats the rule as violated`, () => {
        expect(rejectUnsafePattern(pattern), pattern).toBeNull();
        const spec: PolicyRuleSpec = { ...base, operator: "matches", value: pattern };
        const started = performance.now();
        expect(valueSatisfies(spec, subject)).toBe(false);
        // two per-value limits: a first timeout is tried once more before it is believed
        expect(performance.now() - started).toBeLessThan(400);

        // the stall belongs to that value, not to the pattern: a later value is judged on its
        // own (each is held to the same per-value limit, so a second one cannot run on for long)
        const again = performance.now();
        expect(valueSatisfies(spec, subject)).toBe(false);
        expect(performance.now() - again).toBeLessThan(300);

        // the self-test says why, rather than reporting a silent pass
        const verdict = evaluateSpec(spec, nestValue(spec.attribute, subject));
        expect(verdict.violates).toBe(true);
        expect(verdict.reason).toContain("too slow to evaluate");
      });
    }

    it("refuses at validation when the author's own example is too slow", () => {
      const spec: PolicyRuleSpec = {
        ...base,
        operator: "matches",
        value: "^.*.*.*.*y$",
        example_compliant: "y",
        example_violating: "a".repeat(MAX_MATCH_SUBJECT),
      };
      const started = performance.now();
      const errs = validateSpec(spec);
      expect(performance.now() - started).toBeLessThan(400);
      expect(errs.join("\n")).toContain("too slow to evaluate");
    });

    it("fails the self-test of a rule whose pattern is too slow on its fixture", () => {
      const spec: PolicyRuleSpec = {
        ...base,
        operator: "matches",
        value: "^.*.*.*.*z$",
        example_compliant: "z",
        example_violating: "a".repeat(MAX_MATCH_SUBJECT),
      };
      const report = selfTestSpec(spec);
      expect(report.cases.map((c) => c.reason).join("\n")).toContain("too slow to evaluate");
    });

    it("leaves ordinary patterns and values alone", () => {
      const cases: [string, string, boolean][] = [
        ["^AES256$", "AES256", true],
        ["^AES256$", "AES128", false],
        ["^arn:aws:[a-z0-9-]+", "arn:aws:s3", true],
        ["^[\\w.-]+@[\\w.-]+\\.[a-z]{2,}$", "ops@example.com", true],
        ["^acme-(dev|stage|prod)-[a-z0-9]{2,8}$", "acme-prod-web01", true],
        ["^.*foo.*$", `${"a".repeat(MAX_MATCH_SUBJECT - 10)}foo`, true],
        ["^.*.*x$", `${"a".repeat(MAX_MATCH_SUBJECT - 1)}x`, true],
      ];
      for (const [pattern, subject, expected] of cases) {
        const spec: PolicyRuleSpec = { ...base, operator: "matches", value: pattern };
        expect(valueSatisfies(spec, subject), `${pattern} on ${subject.slice(0, 20)}`).toBe(
          expected,
        );
      }
    });

    it("does not call a value compliant on the strength of a compliant prefix", () => {
      const spec: PolicyRuleSpec = { ...base, operator: "matches", value: "^a+$" };
      expect(valueSatisfies(spec, "a".repeat(MAX_MATCH_SUBJECT))).toBe(true);
      expect(valueSatisfies(spec, `${"a".repeat(MAX_MATCH_SUBJECT)}!`)).toBe(false);
      // too long to test, so it fails closed even when the whole value would match
      expect(valueSatisfies(spec, "a".repeat(MAX_MATCH_SUBJECT + 1))).toBe(false);
      const verdict = evaluateSpec(
        spec,
        nestValue(spec.attribute, "a".repeat(MAX_MATCH_SUBJECT + 1)),
      );
      expect(verdict.violates).toBe(true);
      expect(verdict.reason).toContain(`longer than ${MAX_MATCH_SUBJECT} characters`);
      expect(verdict.reason.length).toBeLessThan(400);
    });

    it("catches a wildcard hidden behind a long compliant prefix", () => {
      const spec: PolicyRuleSpec = { ...base, operator: "matches", value: "^[^*]*$" };
      const policy = `${"a".repeat(MAX_MATCH_SUBJECT)}*`;
      expect(evaluateSpec(spec, nestValue(spec.attribute, policy)).violates).toBe(true);
    });

    it("refuses an author example too long to test", () => {
      const spec: PolicyRuleSpec = {
        ...base,
        operator: "matches",
        value: "^a+$",
        example_compliant: "a",
        example_violating: "a".repeat(MAX_MATCH_SUBJECT + 1),
      };
      expect(validateSpec(spec).join("\n")).toContain("longer than");
    });

    it("does not let one slow value make the pattern violating for every other value", () => {
      const spec: PolicyRuleSpec = { ...base, operator: "matches", value: "^.*.*.*.*x$" };
      expect(valueSatisfies(spec, "a".repeat(MAX_MATCH_SUBJECT))).toBe(false); // too slow
      expect(valueSatisfies(spec, "x")).toBe(true);
      expect(evaluateSpec(spec, nestValue(spec.attribute, "x")).violates).toBe(false);
    });

    it("remembers a value that timed out, so repeating it costs no further timeout", () => {
      const spec: PolicyRuleSpec = {
        ...base,
        attribute: "rules.algo",
        operator: "matches",
        value: "^.*.*.*.*x$",
      };
      const subject = "b".repeat(MAX_MATCH_SUBJECT);
      const nested = { rules: [{ algo: subject }] };
      const first = evaluateSpec(spec, nested);
      expect(first.violates).toBe(true);
      expect(first.reason).toContain("too slow to evaluate");

      const started = performance.now();
      for (let i = 0; i < 20; i++) {
        const again = evaluateSpec(spec, nested);
        expect(again.violates).toBe(true);
        expect(again.reason).toContain("too slow to evaluate");
      }
      expect(performance.now() - started).toBeLessThan(50);

      // only that value is remembered: a different one is still judged on its own
      expect(valueSatisfies(spec, "x")).toBe(true);
    });

    it("bounds the time one rule spends over a long list of slow values", () => {
      const spec: PolicyRuleSpec = {
        ...base,
        attribute: "rules.algo",
        operator: "matches",
        value: "^.*.*.*.*x$",
      };
      const rules = Array.from({ length: 100 }, () => ({ algo: "a".repeat(MAX_MATCH_SUBJECT) }));
      const started = performance.now();
      const verdict = evaluateSpec(spec, { rules });
      // 100 values at the 100 ms per-value limit would be 10 s
      expect(performance.now() - started).toBeLessThan(1500);
      expect(verdict.violates).toBe(true);
      expect(verdict.reason).toContain("too slow to evaluate");
    });
  });

  it("refuses syntax RE2 does not share, because the emitted policy is RE2", () => {
    const cases: Record<string, string> = {
      "(?=x)y": "lookahead",
      "(?!x)y": "lookahead",
      "(?<=a)b": "lookbehind",
      "(?<!a)b": "lookbehind",
      "(a)\\1": "backreference",
      "(?<n>a)\\k<n>": "backreference",
      "\\p{Lu}+": "\\p",
      "\\P{Lu}": "\\P",
      "\\u0041": "\\u",
      "\\cJ": "\\c",
      "^\\Afoo\\z": "\\A",
      "foo\\Z": "\\Z",
      "\\x{41}": "\\x",
      "[\\b]": "inside a character class",
      "[[:alpha:]]": "POSIX",
      "[]a": "empty character class",
      "[^]": "empty character class",
    };
    for (const [p, mentions] of Object.entries(cases)) {
      const why = rejectUnsafePattern(p);
      expect(why, p).not.toBeNull();
      expect(why, p).toContain(mentions);
    }
  });

  it("refuses what JavaScript accepts and RE2 rejects: counts over 1000 and class escapes in a range", () => {
    // RE2 allows a repeat count of at most 1000; where it refuses the rule, Rego leaves it
    // undefined and the policy denies nothing
    for (const p of [
      "a{1001}",
      "(a{500}){500}",
      "(?:a{2}){501}",
      "^a{1000,}b{1001}$",
      "a{1001,}",
    ]) {
      expect(rejectUnsafePattern(p), p).toContain("repeat count");
    }
    // `[\s-a]` is three members to JavaScript and an invalid range to RE2
    for (const p of ["[\\s-a]", "[a-\\d]", "[\\w-.]", "[x\\S-z]"]) {
      expect(rejectUnsafePattern(p), p).toContain("hyphen");
    }
    for (const p of [
      "a{1000}",
      "(a{30}){30}",
      "[\\s-]",
      "[-\\s]",
      "[\\w.-]",
      "[a-z\\d]",
      "^[a-z]{2,8}$",
    ]) {
      expect(rejectUnsafePattern(p), p).toBeNull();
    }
  });

  it("does not mistake an escaped or classed metacharacter for syntax", () => {
    // an escaped paren is not a group, a quantifier inside a class is not one
    for (const p of ["\\(a+\\)+", "[+*|]+", "[(]a", "a\\\\(b)", "\\[(?=a)"]) {
      const why = rejectUnsafePattern(p);
      // the last is a literal `[` then a real lookahead, so only that one is refused
      expect(why === null, p).toBe(p !== "\\[(?=a)");
    }
  });

  it("makes validateSpec return the refusal for a lookaround rule", () => {
    const { value: _v, ...rest } = base;
    const spec = {
      ...rest,
      operator: "matches",
      value: "(?=x)y",
      example_compliant: "xy",
      example_violating: "z",
    } as PolicyRuleSpec;
    expect(validateSpec(spec).join("\n")).toContain("lookahead");
  });

  it("refuses a pattern that does not compile", () => {
    expect(rejectUnsafePattern("([")).toContain("does not compile");
  });

  it("treats an unsafe pattern as NOT satisfied, so the rule fires", () => {
    // Satisfying it would let an unsafe pattern pass everything — the vacuous
    // rule this module refuses on principle.
    const spec: PolicyRuleSpec = { ...base, operator: "matches", value: "(a+)+$" };
    expect(valueSatisfies(spec, "aaaa")).toBe(false);
  });

  it("caps the subject a matches rule is run against, and fails closed past the cap", () => {
    const spec: PolicyRuleSpec = { ...base, operator: "matches", value: "^a+$" };
    expect(valueSatisfies(spec, "a".repeat(MAX_MATCH_SUBJECT))).toBe(true);
    // Past the cap the value is not tested, and an untested value is not a compliant one: the
    // emitted policy matches the whole string and would flag a trailing mismatch.
    expect(valueSatisfies(spec, `${"a".repeat(MAX_MATCH_SUBJECT)}!`)).toBe(false);
  });
});

describe("path resolution is universal over lists", () => {
  it("flattens a list segment and requires every element to hold", () => {
    const spec: PolicyRuleSpec = { ...base, attribute: "rules.algo" };
    expect(evaluateSpec(spec, { rules: [{ algo: "AES256" }, { algo: "AES256" }] }).violates).toBe(
      false,
    );
    expect(evaluateSpec(spec, { rules: [{ algo: "AES256" }, { algo: "none" }] }).violates).toBe(
      true,
    );
  });

  it("returns nothing for a path that resolves to nothing", () => {
    expect(resolvePath({ a: 1 }, "b.c")).toEqual([]);
  });

  it("drops nulls, so `present` means a real value", () => {
    expect(resolvePath({ a: null }, "a")).toEqual([]);
  });

  it("resolves own keys only — an inherited Object.prototype member is absent, as it is in Rego", () => {
    for (const key of ["toString", "constructor", "hasOwnProperty", "__proto__"]) {
      expect(resolvePath({ tags: {} }, `tags.${key}`), key).toEqual([]);
      const { value: _value, ...rest } = base;
      const spec: PolicyRuleSpec = { ...rest, attribute: `tags.${key}`, operator: "present" };
      expect(validateSpec(spec), key).toEqual([]);
      expect(evaluateSpec(spec, { tags: {} }).violates, key).toBe(true);
    }
    expect(resolvePath({ tags: { toString: "x" } }, "tags.toString")).toEqual(["x"]);
  });

  it("keeps a present-but-empty list distinct from an absent one for non_empty", () => {
    // default: a leaf list flattens into its elements, so an empty one is nothing
    expect(resolvePath({ a: [] }, "a")).toEqual([]);
    expect(resolvePath({ a: [] }, "a", { keepEmptyList: true })).toEqual([[]]);
    // only the LEAF is kept; an absent key, a null and an empty parent still resolve to nothing
    expect(resolvePath({}, "a", { keepEmptyList: true })).toEqual([]);
    expect(resolvePath({ a: null }, "a", { keepEmptyList: true })).toEqual([]);
    expect(resolvePath({ a: [] }, "a.b", { keepEmptyList: true })).toEqual([]);
    expect(resolvePath({ a: [{ b: [] }, { b: [1] }] }, "a.b", { keepEmptyList: true })).toEqual([
      [],
      1,
    ]);
  });

  it("fails non_empty on an empty list whatever when_absent says", () => {
    for (const when_absent of ["compliant", "violation"] as const) {
      const spec = noOperand({ attribute: "security_groups", operator: "non_empty", when_absent });
      expect(evaluateSpec(spec, { security_groups: [] }).violates, when_absent).toBe(true);
      expect(evaluateSpec(spec, { security_groups: ["sg-1"] }).violates, when_absent).toBe(false);
      // a key that is not there at all is still decided by when_absent
      expect(evaluateSpec(spec, {}).violates, when_absent).toBe(when_absent === "violation");
    }
  });

  it("leaves other operators reading an empty list as absent (an unwritten block is `[]` in plan JSON)", () => {
    const present = noOperand({ operator: "present", when_absent: "violation" });
    expect(evaluateSpec(present, { block: [] }).violates).toBe(true);
  });

  it("decides an absent attribute with when_absent, never a guess", () => {
    expect(evaluateSpec({ ...base, when_absent: "violation" }, {}).violates).toBe(true);
    expect(evaluateSpec({ ...base, when_absent: "compliant" }, {}).violates).toBe(false);
  });
});

describe("comparison operators are type-guarded", () => {
  it("does not order across types the way unguarded Rego would", () => {
    // `"5" >= 1` is true in Rego unguarded; the emitted policy mirrors this
    // function, so this must be false on both sides.
    const spec: PolicyRuleSpec = { ...base, operator: "gte", value: 1 };
    expect(valueSatisfies(spec, "5")).toBe(false);
    expect(valueSatisfies(spec, 5)).toBe(true);
  });

  it("non_empty understands strings, arrays and objects", () => {
    const spec: PolicyRuleSpec = { ...base, operator: "non_empty" };
    expect(valueSatisfies(spec, "x")).toBe(true);
    expect(valueSatisfies(spec, "")).toBe(false);
    expect(valueSatisfies(spec, [1])).toBe(true);
    expect(valueSatisfies(spec, [])).toBe(false);
    expect(valueSatisfies(spec, { a: 1 })).toBe(true);
    expect(valueSatisfies(spec, {})).toBe(false);
    expect(valueSatisfies(spec, 3)).toBe(false);
  });

  it("has a branch for every declared operator", () => {
    // A new operator with no branch would fall through and return undefined;
    // this fails first, before either consumer ships the gap.
    for (const operator of POLICY_OPERATORS) {
      expect(typeof valueSatisfies({ ...base, operator, value: "x" }, "x"), operator).toBe(
        "boolean",
      );
    }
  });
});

/**
 * Every operator must be able to produce a WORKING fixture pair — one the rule
 * accepts and one it denies. This is not a coverage exercise: `selfTestSpec` is
 * what stands between an org and a vacuous rule, and it can only refuse a rule
 * that never fires if it can first build something for that rule to fire on. An
 * operator whose fixture generator falls through to the sentinel would make
 * every rule using it self-test as "denies nothing" and be refused — or worse,
 * as passing on a fixture that proves nothing.
 */
describe("self-test builds a usable fixture pair for every operator", () => {
  /**
   * A spec per operator that a real author could plausibly write. `matches` is
   * the one that cannot have its fixtures derived — a value satisfying an
   * arbitrary regex is not something you can synthesise — so the spec is
   * required to carry explicit examples, and `validateSpec` says so.
   *
   * `present` / `absent` are the pair whose whole meaning is the ABSENT case, so
   * they take `when_absent` from the opposite side: a `present` rule that treated
   * absence as compliant would deny nothing at all, which is the vacuity this
   * module exists to refuse (asserted separately above).
   */
  const { value: _unused, ...noOperand } = base;

  const specFor = (operator: (typeof POLICY_OPERATORS)[number]): PolicyRuleSpec => {
    switch (operator) {
      case "in":
      case "not_in":
        return { ...base, operator, value: ["AES256", "aws:kms"] };
      case "gte":
      case "lte":
        return { ...base, operator, value: 10 };
      case "matches":
        return {
          ...base,
          operator,
          value: "^AES",
          example_compliant: "AES256",
          example_violating: "none",
        };
      // `value` is OMITTED, not set to undefined: `exactOptionalPropertyTypes`
      // is on, and these operators take no operand at all.
      case "present":
      case "non_empty":
      case "is_true":
      case "is_false":
        return { ...noOperand, operator, when_absent: "violation" };
      case "absent":
        return { ...noOperand, operator, when_absent: "compliant" };
      default:
        return { ...base, operator, value: "AES256" };
    }
  };

  for (const operator of POLICY_OPERATORS) {
    it(operator, () => {
      const spec = specFor(operator);
      expect(validateSpec(spec), `${operator} spec is not even valid`).toEqual([]);

      // Always the absent case, plus whichever value fixtures the operator can
      // have synthesised — `absent`/`present` have nothing meaningful on one side.
      const fixtures = buildFixtures(spec);
      expect(
        fixtures.map((f) => f.kind),
        operator,
      ).toContain("absent");

      // Each generated fixture must behave exactly as it is labelled. That is
      // the entire claim a passing self-test makes, so assert it directly rather
      // than trusting the report.
      for (const f of fixtures) {
        expect(evaluateSpec(spec, f.values).violates, `${operator}/${f.kind}`).toBe(
          f.expect_violation,
        );
      }

      const report = selfTestSpec(spec);
      expect(report.denies_something, `${operator} denies nothing`).toBe(true);
      expect(report.passed, `${operator}: ${JSON.stringify(report.cases)}`).toBe(true);
    });
  }
});

describe("fixtures and ids", () => {
  it("nests a dotted path around its leaf", () => {
    expect(nestValue("a.b.c", 1)).toEqual({ a: { b: { c: 1 } } });
  });

  it("adds an empty-list fixture for non_empty only, and the self-test runs it", () => {
    const nonEmpty = noOperand({ operator: "non_empty" });
    const empty = buildFixtures(nonEmpty).find((f) => f.kind === "empty");
    expect(empty?.values).toEqual(nestValue(base.attribute, []));
    expect(empty?.expect_violation).toBe(true);
    expect(buildFixtures(base).some((f) => f.kind === "empty")).toBe(false);
    const report = selfTestSpec(nonEmpty);
    expect(report.cases.map((c) => c.kind)).toContain("empty");
    expect(report.passed).toBe(true);
  });

  it("builds a compliant and a violating fixture for a rule", () => {
    const kinds = buildFixtures(base).map((f) => f.kind);
    expect(kinds).toContain("compliant");
    expect(kinds).toContain("violating");
  });

  it("names no product in the values it generates, and takes a host's own", () => {
    const equals = { ...base, operator: "equals" as const, value: "AES256" };
    const present = noOperand({ operator: "present" });
    const text = (fixtures: ReturnType<typeof buildFixtures>) =>
      JSON.stringify(fixtures.map((f) => f.values));
    const neutral = text([...buildFixtures(equals), ...buildFixtures(present)]);
    expect(neutral).toContain("__policy_fixture_noncompliant__");
    expect(neutral).toContain("policy-fixture-value");
    expect(neutral).not.toMatch(/arkwarden/i);

    const own = { sentinel: "__acme_noncompliant__", placeholder: "acme-value" };
    const branded = text([...buildFixtures(equals, own), ...buildFixtures(present, own)]);
    expect(branded).toContain("__acme_noncompliant__");
    expect(branded).toContain("acme-value");
    expect(branded).not.toContain("policy-fixture");
  });

  it("qualifies an id the same way the engine does", () => {
    expect(authoredRuleId("s3-sse-aes256")).toBe("policy:s3-sse-aes256");
  });
});

describe("evaluateSpec with a repeated block where one element omits the attribute", () => {
  const { value: _unused, ...shared } = base;
  const rule: PolicyRuleSpec = {
    ...shared,
    attribute: "ebs_block_device.encrypted",
    operator: "is_true",
    when_absent: "violation",
  };
  const set = { encrypted: true };

  it("violates with when_absent=violation, however the attribute is missing", () => {
    for (const other of [{}, { encrypted: null }, null]) {
      const verdict = evaluateSpec(rule, { ebs_block_device: [set, other] });
      expect(verdict.violates, JSON.stringify(other)).toBe(true);
      expect(verdict.reason).toContain("absent from at least one block");
    }
  });

  it("violates when a nested block before the leaf is an empty list", () => {
    const nested = { ...rule, attribute: "rule.apply.encrypted" };
    expect(evaluateSpec(nested, { rule: [{ apply: [set] }, { apply: [] }] }).violates).toBe(true);
    expect(evaluateSpec(nested, { rule: [{ apply: [set] }, { apply: null }] }).violates).toBe(true);
    expect(evaluateSpec(nested, { rule: [{ apply: [set] }] }).violates).toBe(false);
  });

  it("stays compliant with when_absent=compliant, or with an empty list at the leaf", () => {
    const lenient = { ...rule, when_absent: "compliant" as const };
    expect(evaluateSpec(lenient, { ebs_block_device: [set, {}] }).violates).toBe(false);
    const list = { ...rule, attribute: "ingress.cidrs", operator: "not_in" as const, value: ["x"] };
    expect(evaluateSpec(list, { ingress: [{ cidrs: ["a"] }, { cidrs: [] }] }).violates).toBe(false);
  });
});
