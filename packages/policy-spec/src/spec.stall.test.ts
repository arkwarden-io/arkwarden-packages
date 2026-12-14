import type { Context, RunningScriptOptions } from "node:vm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  evaluateSpec,
  MAX_MATCH_SUBJECT,
  nestValue,
  type PolicyRuleSpec,
  selfTestSpec,
  UNDETERMINED_MESSAGES,
  validateSpec,
  valueSatisfies,
} from "./spec.ts";

/**
 * A stall of the process (a GC pause, paging, a saturated CI worker) cannot be produced on
 * demand, so `node:vm` is wrapped: while `stalls.pending` is positive, a test is interrupted as
 * V8 interrupts one at the time limit, without running. Otherwise the real script runs, and
 * `stalls.runs` counts every attempt either way. Its own file, so the wrapper reaches no other
 * suite; each test uses values of its own, because remembered verdicts outlive a test.
 */
const stalls = vi.hoisted(() => ({ pending: 0, runs: 0, skip: 0 }));

vi.mock("node:vm", async (importOriginal) => {
  const vm = await importOriginal<typeof import("node:vm")>();
  class StallingScript extends vm.Script {
    override runInContext(context: Context, options?: RunningScriptOptions): unknown {
      stalls.runs++;
      if (stalls.skip > 0) {
        // let this many attempts through before the stalls start
        stalls.skip--;
        return super.runInContext(context, options);
      }
      if (stalls.pending > 0) {
        stalls.pending--;
        throw new Error(`Script execution timed out after ${options?.timeout}ms`);
      }
      return super.runInContext(context, options);
    }
  }
  return { ...vm, Script: StallingScript };
});

const base: PolicyRuleSpec = {
  id: "s3-sse",
  title: "S3 encryption",
  source_requirement: "Buckets must be encrypted",
  resource_type: "aws_s3_bucket",
  attribute: "sse.algorithm",
  operator: "matches",
  value: "^AES256$",
  theme: "encryption-at-rest",
  severity: "high",
  when_absent: "violation",
  message: "Enable AES256",
};

beforeEach(() => {
  stalls.pending = 0;
  stalls.runs = 0;
  stalls.skip = 0;
});

describe("a transient stall", () => {
  it("does not condemn a fast pattern, then or later", () => {
    const spec: PolicyRuleSpec = { ...base, value: "^acme-(dev|prod)$" };
    stalls.pending = 1;
    expect(valueSatisfies(spec, "acme-prod")).toBe(true);
    expect(stalls.runs).toBe(2); // the stalled test, then the one that answered

    // not remembered: the next call runs the test again and gets the real answer
    expect(valueSatisfies(spec, "acme-prod")).toBe(true);
    expect(valueSatisfies(spec, "acme-qa")).toBe(false);
    expect(stalls.runs).toBe(4);
  });

  it("does not report a compliant resource as violating", () => {
    const spec: PolicyRuleSpec = { ...base, value: "^aws:kms$" };
    const values = nestValue(spec.attribute, "aws:kms");
    stalls.pending = 1;
    const verdict = evaluateSpec(spec, values);
    expect(verdict.violates).toBe(false);
    expect(verdict.reason).not.toContain("too slow");
    expect(evaluateSpec(spec, values).violates).toBe(false);
    expect(evaluateSpec(spec, nestValue(spec.attribute, "AES256")).violates).toBe(true);
  });

  it("does not stop the rule from being saved, then or on the next save", () => {
    const spec: PolicyRuleSpec = {
      ...base,
      value: "^(AES256|aws:kms)$",
      example_compliant: "aws:kms",
      example_violating: "none",
    };
    stalls.pending = 1;
    expect(validateSpec(spec)).toEqual([]);
    expect(validateSpec(spec)).toEqual([]);
  });
});

describe("a timeout that repeats", () => {
  it("is refused and remembered after a second full-limit attempt, and not run again", () => {
    const spec: PolicyRuleSpec = { ...base, value: "^gp3$" };
    stalls.pending = 2;
    expect(valueSatisfies(spec, "gp3")).toBe(false);
    expect(stalls.runs).toBe(2);

    // remembered for this value: no further attempt, so a hostile pair costs its timeouts once
    expect(valueSatisfies(spec, "gp3")).toBe(false);
    expect(stalls.runs).toBe(2);
    // and only for this value
    expect(valueSatisfies(spec, "gp2")).toBe(false);
    expect(stalls.runs).toBe(3);
  });

  // a wall-clock ceiling inside: a loaded runner can miss it once, a regression misses it every time
  it("refuses a real catastrophic pattern, remembers it, and pays its timeouts once", {
    retry: 2,
  }, () => {
    // accepted by the structural check (no group to nest), so only the budget stops it
    const spec: PolicyRuleSpec = { ...base, value: "^.*.*.*.*x$" };
    const values = nestValue(spec.attribute, "c".repeat(MAX_MATCH_SUBJECT));
    const first = evaluateSpec(spec, values);
    expect(first.violates).toBe(true);
    expect(first.reason).toContain("too slow to evaluate");
    expect(stalls.runs).toBe(2);

    const started = performance.now();
    for (let i = 0; i < 5; i++) {
      const again = evaluateSpec(spec, values);
      expect(again.violates).toBe(true);
      expect(again.reason).toContain("too slow to evaluate");
    }
    expect(stalls.runs).toBe(2);
    expect(performance.now() - started).toBeLessThan(50);

    // the save is refused the same way
    expect(
      validateSpec({
        ...spec,
        example_compliant: "x",
        example_violating: "c".repeat(MAX_MATCH_SUBJECT),
      }).join("\n"),
    ).toContain("too slow to evaluate");
  });
});

describe("a value that could not be checked", () => {
  it("is undetermined, and still violates, when only slowness blocked the verdict", () => {
    const spec: PolicyRuleSpec = { ...base, attribute: "rules.algo", value: "^und-ok$" };
    stalls.pending = 2;
    const verdict = evaluateSpec(spec, { rules: [{ algo: "und-ok-1" }, { algo: "und-ok" }] });
    // the first value timed out twice; the second, tested for real, is compliant
    expect(verdict.violates).toBe(true);
    expect(verdict.undetermined).toBe("too_slow");
    expect(verdict.reason).toBe(UNDETERMINED_MESSAGES.too_slow);
  });

  it("is undetermined, and still violates, when only length blocked the verdict", () => {
    const spec: PolicyRuleSpec = { ...base, attribute: "rules.algo", value: "^a+$" };
    const verdict = evaluateSpec(spec, {
      rules: [{ algo: "a".repeat(MAX_MATCH_SUBJECT + 1) }, { algo: "aaa" }],
    });
    expect(verdict.violates).toBe(true);
    expect(verdict.undetermined).toBe("too_long");
    expect(verdict.reason).toBe(UNDETERMINED_MESSAGES.too_long);
  });

  it("gives way to a real violation, which keeps its own reason", () => {
    const spec: PolicyRuleSpec = { ...base, attribute: "rules.algo", value: "^und-real$" };
    stalls.pending = 2;
    const verdict = evaluateSpec(spec, {
      rules: [{ algo: "und-real" }, { algo: "und-wrong" }],
    });
    expect(verdict.violates).toBe(true);
    expect(verdict.undetermined).toBeUndefined();
    expect(verdict.reason).toContain('1 of 2 value(s) fail matches: "und-wrong"');
    expect(verdict.reason).toContain("1 more value(s) could not be checked");
    expect(verdict.reason).not.toContain("too slow to evaluate");
  });

  it("gives way to a real violation alongside a value too long to check", () => {
    const spec: PolicyRuleSpec = { ...base, attribute: "rules.algo", value: "^a+$" };
    const verdict = evaluateSpec(spec, {
      rules: [{ algo: "a".repeat(MAX_MATCH_SUBJECT + 1) }, { algo: "b" }],
    });
    expect(verdict.violates).toBe(true);
    expect(verdict.undetermined).toBeUndefined();
    expect(verdict.reason).toContain('1 of 2 value(s) fail matches: "b"');
    expect(verdict.reason).not.toContain(`longer than ${MAX_MATCH_SUBJECT}`);
  });

  it("does not pass a rule whose violating fixture only 'violates' because it could not be checked", () => {
    const spec: PolicyRuleSpec = {
      ...base,
      value: "^und-pass$",
      example_compliant: "und-pass",
      example_violating: "und-fail",
    };
    stalls.skip = 1; // the compliant fixture is checked for real
    stalls.pending = 2; // the violating one stalls, and so does its retry
    const report = selfTestSpec(spec);
    expect(report.cases.find((c) => c.kind === "compliant")?.passed).toBe(true);
    const violating = report.cases.find((c) => c.kind === "violating");
    expect(violating?.undetermined).toBe("too_slow");
    // the case reads as denied, which is why the report must not read as passed
    expect(violating?.passed).toBe(true);
    expect(report.denies_something).toBe(true);
    expect(report.undetermined).toBe("too_slow");
    expect(report.passed).toBe(false);
  });

  it("is surfaced by the self-test, on the case and on the report", () => {
    const spec: PolicyRuleSpec = {
      ...base,
      value: "^und-self$",
      example_compliant: "und-self",
      example_violating: "und-other",
    };
    stalls.pending = 2; // the compliant fixture runs first
    const report = selfTestSpec(spec);
    const compliant = report.cases.find((c) => c.kind === "compliant");
    expect(compliant?.actual).toBe(true);
    expect(compliant?.passed).toBe(false);
    expect(compliant?.undetermined).toBe("too_slow");
    expect(report.cases.find((c) => c.kind === "violating")?.undetermined).toBeUndefined();
    expect(report.undetermined).toBe("too_slow");
    expect(report.passed).toBe(false);
  });

  it("is surfaced by validateSpec as a distinct, recognisable error", () => {
    const slow: PolicyRuleSpec = {
      ...base,
      value: "^und-val$",
      example_compliant: "und-val",
      example_violating: "und-nope",
    };
    stalls.pending = 2;
    expect(validateSpec(slow)).toEqual([UNDETERMINED_MESSAGES.too_slow]);

    const long: PolicyRuleSpec = {
      ...base,
      value: "^a+$",
      example_compliant: "a",
      example_violating: "a".repeat(MAX_MATCH_SUBJECT + 1),
    };
    expect(validateSpec(long)).toEqual([UNDETERMINED_MESSAGES.too_long]);
  });
});
