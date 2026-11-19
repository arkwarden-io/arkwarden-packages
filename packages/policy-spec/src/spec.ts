/**
 * The authored-policy rule spec: validate it, evaluate it, and self-test it.
 *
 * WHY THIS IS SHARED CODE RATHER THAN A SHARED FIXTURE. Rego's worst failure mode
 * is silent. A rule referencing a field the plan JSON does not have is not an
 * error — it is *vacuously satisfied*, so it never denies. A policy that reads as
 * enforced and passes everything is worse than no policy, because a control owner
 * ticks the box and nothing in the diff shows it.
 *
 * The engine refuses such a spec at emit time. The Cloud has to refuse the same
 * spec at the moment a human saves it, or an org carries a rule the engine will
 * never emit. So both sides need the SAME validate/evaluate/self-test semantics —
 * and until this package they each had their own copy, pinned by a hand-authored
 * `contracts/policy-rule-selftest.json`. It was the only cross-repo pair
 * mirroring LOGIC rather than a file format, which is exactly the case a fixture
 * handles worst: two implementations can pass every pinned case and still
 * disagree on an input neither fixture covers.
 *
 * WHAT STAYS WITH EACH CONSUMER. The engine keeps Rego emission (`emitRego`,
 * `REGO_PRELUDE`) on top of these primitives. The Cloud keeps its authoring gate
 * — the composition of `validateSpec` + `selfTestSpec` into one save-time
 * decision, whose messages are author-facing UI copy. Neither belongs here.
 *
 * This module emits no Rego and reads no configuration. Pure, and import-light on
 * purpose: `severity` comes from the report wire's vocabulary and `theme` from the
 * crosswalk's, because those are the same vocabularies the rest of the product
 * speaks.
 */
import { CROSSWALK_THEMES, isCrosswalkTheme } from "@infraweaver-io/crosswalk/themes";
import { SEVERITIES, type Severity } from "@infraweaver-io/report-contract/enums";

/** Membership probe for the severity vocabulary — `severity` arrives from an
 *  authored spec, so it is a runtime value, not a checked type. */
const SEVERITY_SET: ReadonlySet<string> = new Set(SEVERITIES);

/** The closed predicate set. Anything not expressible here is not authorable —
 *  an operator we cannot evaluate in process is one whose rule we cannot
 *  self-test. */
export const POLICY_OPERATORS = [
  "equals",
  "not_equals",
  "in",
  "not_in",
  "present",
  "absent",
  "is_true",
  "is_false",
  "matches",
  "gte",
  "lte",
  "non_empty",
] as const;

export type PolicyOperator = (typeof POLICY_OPERATORS)[number];
type PolicyScalar = string | number | boolean;
type WhenAbsent = "violation" | "compliant";

const SCALAR_OPERAND: ReadonlySet<string> = new Set([
  "equals",
  "not_equals",
  "matches",
  "gte",
  "lte",
]);
const LIST_OPERAND: ReadonlySet<string> = new Set(["in", "not_in"]);
const NO_OPERAND: ReadonlySet<string> = new Set([
  "present",
  "absent",
  "is_true",
  "is_false",
  "non_empty",
]);
const NUMERIC_OPERAND: ReadonlySet<string> = new Set(["gte", "lte"]);

export interface PolicyRuleSpec {
  id: string;
  title: string;
  /** The sentence of the source standard this rule came from, quoted. The audit
   *  trail from prose to policy — a rule with no citation should not exist. */
  source_requirement: string;
  resource_type: string;
  /** Dotted path into the resource's planned values. A segment resolving to a
   *  list is flattened, and the rule must hold for every element. */
  attribute: string;
  operator: PolicyOperator;
  value?: PolicyScalar | PolicyScalar[];
  /** REQUIRED and never defaulted: what the rule concludes when the attribute is
   *  not set at all. `sse_algorithm` absent means unencrypted (violation);
   *  `acl` absent means the private default (compliant). Same shape, opposite
   *  answer — so it is stated, never guessed. */
  when_absent: WhenAbsent;
  severity: Severity;
  theme: string;
  message: string;
  example_compliant?: PolicyScalar;
  example_violating?: PolicyScalar;
}

// Mirrored verbatim from the engine's policyAuthor.ts — the Cloud gate must
// never accept a spec the engine's validateSpec would refuse at emit time.
/**
 * Bounds on a `matches` pattern, and why a compile check is not enough.
 *
 * The pattern reaches us from a rule author and the subject is a planned value
 * from a customer repository, so neither half of `new RegExp(v).test(value)` is
 * ours. `(a+)+$` compiles perfectly and backtracks exponentially; V8 has no
 * regex timeout and no backtracking budget. On THIS side that is worse than on
 * the engine's: a route worker is shared, so one such pattern stops serving
 * every tenant it is handling, not one Action run.
 *
 * MITIGATION, NOT PROOF. Whether an arbitrary pattern backtracks catastrophically
 * is not a question a syntactic check settles. What this refuses is the CONSTRUCT
 * every practical ReDoS is built from — a quantified group whose body itself
 * repeats or alternates — at AUTHORING time, where the author is told and can
 * write something else. The subject cap bounds the fuel for anything that slips
 * past; it does not make an exponential pattern linear.
 *
 * MIRRORED in the engine (infraweaver-action `src/mcp/terraform/policyAuthor.ts`
 * `rejectUnsafePattern`) and pinned from both sides by
 * `contracts/policy-rule-selftest.json`. If the two drift, an org saves a rule
 * the engine refuses to emit — a policy that reads as enforced and enforces
 * nothing, the exact failure this contract exists to prevent.
 */
const MAX_PATTERN_LENGTH = 512;
/** Longest planned value a `matches` rule is run against. */
export const MAX_MATCH_SUBJECT = 4096;

/** An escape that means the same thing in a JavaScript regex and in RE2. */
const SHARED_ESCAPE = /[dDsSwWtnrfv]/;

/** `{n}`, `{n,}` or `{n,m}` at the start of `rest`: whether it is a quantifier, and whether it has a comma. */
function braceQuantifier(rest: string): { length: number; ranged: boolean } | null {
  const m = /^\{\d+(,\d*)?\}/.exec(rest);
  return m ? { length: m[0].length, ranged: m[1] !== undefined } : null;
}

type PatternScan = {
  /** The first construct JavaScript reads one way and RE2 another (or not at all), or null. */
  notRe2: string | null;
  /** A repeated group whose body repeats or alternates — the shape behind `(a+)+`. */
  nestedRepeat: boolean;
};

/**
 * One pass over a pattern that has already compiled as a JavaScript regex.
 *
 * Two questions, both about SYNTAX the `RegExp` constructor cannot answer:
 *
 * 1. Is every construct one that RE2 reads the way JavaScript does? The pattern
 *    is self-tested here as a JavaScript regex but enforced as RE2 — Rego's
 *    `regex.match` is Go's RE2-syntax engine and tfpolicy's `core::regex` is
 *    RE2 as well. Lookaround and backreferences do not exist in RE2 (a rule using
 *    them fails to compile there, and in Rego a built-in error makes the rule
 *    undefined: it denies nothing). Other escapes exist in both and mean
 *    different things: with no `u` flag JavaScript reads `\p{Lu}` as the text
 *    `p{Lu}` and `\A` as the letter A, where RE2 reads a Unicode class and
 *    start-of-text. So escapes are WHITELISTED, not blacklisted: a letter escape
 *    outside `d D s S w W t n r f v b B` (and `\xHH`) is refused, whatever it is.
 *    Not covered, because it is semantics and not syntax: JavaScript's `\s`,
 *    `\d`, `\w` and `.` are broader than RE2's on non-ASCII and line-terminator
 *    input.
 * 2. Does a group that repeats or alternates sit under an unbounded quantifier?
 *    Nested groups count (`((a+))+`), which a flat regex over the source cannot
 *    follow. A group is "repeating" if its body has `*`, `+`, a brace quantifier,
 *    an alternation, or a repeating group. Conservative on purpose.
 */
function scanPattern(pattern: string): PatternScan {
  let notRe2: string | null = null;
  let nestedRepeat = false;
  const flag = (why: string) => {
    notRe2 ??= why;
  };
  const groups: { repeats: boolean }[] = [];
  const markRepeating = () => {
    const top = groups[groups.length - 1];
    if (top) top.repeats = true;
  };
  let inClass = false;

  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i] as string;
    if (c === "\\") {
      const e = pattern[i + 1] ?? "";
      if (/[0-9]/.test(e)) flag(`\\${e} (a backreference or octal escape)`);
      else if (e === "k") flag("\\k<name> (a named backreference)");
      else if (e === "x") {
        if (!/^[0-9A-Fa-f]{2}/.test(pattern.slice(i + 2, i + 4)))
          flag("\\x without two hex digits");
      } else if (e === "b" || e === "B") {
        if (inClass) flag(`\\${e} inside a character class`);
      } else if (/[A-Za-z]/.test(e) && !SHARED_ESCAPE.test(e)) {
        flag(`\\${e} (RE2 and JavaScript read it differently or not at all)`);
      }
      i++; // the escaped character is never syntax
      continue;
    }
    if (inClass) {
      if (c === "]") inClass = false;
      else if (c === "[" && pattern[i + 1] === ":") flag("a POSIX class like [[:alpha:]]");
      continue;
    }
    if (c === "[") {
      inClass = true;
      const first = pattern[i + 1] === "^" ? pattern[i + 2] : pattern[i + 1];
      if (first === "]") flag("an empty character class ([] or [^])");
    } else if (c === "(") {
      if (pattern[i + 1] === "?") {
        const k = pattern[i + 2];
        if (k === "=" || k === "!") flag(`lookahead (?${k}`);
        else if (k === "<" && (pattern[i + 3] === "=" || pattern[i + 3] === "!"))
          flag(`lookbehind (?<${pattern[i + 3]}`);
        i++; // the `?` introduces the group; it is not a quantifier
      }
      groups.push({ repeats: false });
    } else if (c === ")") {
      const group = groups.pop();
      const rest = pattern.slice(i + 1).trimStart();
      const brace = braceQuantifier(rest);
      const unbounded = rest[0] === "*" || rest[0] === "+" || brace?.ranged === true;
      // `){n,m}` is refused even over a plain body, as it always was.
      if (group && (unbounded && group.repeats ? true : brace?.ranged === true))
        nestedRepeat = true;
      if (group?.repeats || unbounded) markRepeating();
    } else if (c === "*" || c === "+" || c === "|") {
      markRepeating();
    } else if (c === "{") {
      if (braceQuantifier(pattern.slice(i))) markRepeating();
    }
  }
  return { notRe2, nestedRepeat };
}

/** Why this pattern must not be accepted, or null when it is fine. Pure. */
export function rejectUnsafePattern(pattern: string): string | null {
  if (pattern.length > MAX_PATTERN_LENGTH)
    return `operator 'matches' regex is longer than ${MAX_PATTERN_LENGTH} characters`;
  try {
    new RegExp(pattern);
  } catch (e) {
    return `operator 'matches' regex does not compile: ${(e as Error).message}`;
  }
  const scan = scanPattern(pattern);
  if (scan.notRe2)
    return (
      `operator 'matches' regex uses ${scan.notRe2}, which RE2 does not read the way JavaScript does — ` +
      "the emitted Rego and tfpolicy are RE2, so the rule would fail to compile there or mean something else. " +
      "Stick to the common subset: classes, groups, alternation, quantifiers, anchors and \\d \\s \\w"
    );
  if (scan.nestedRepeat)
    return (
      "operator 'matches' regex nests a quantifier inside a repeated group (e.g. `(a+)+`), " +
      "which can backtrack exponentially and hang the run — rewrite it without the inner repeat"
    );
  return null;
}

/** Compiled `matches` patterns, keyed by source — `valueSatisfies` runs once per
 *  resolved value and recompiling for each was pure waste. */
const patternCache = new Map<string, RegExp>();
/** Patterns are text an org writes, so the cache must not grow with every one a tenant saves. */
const MAX_CACHED_PATTERNS = 256;

function compiledPattern(pattern: string): RegExp | null {
  const hit = patternCache.get(pattern);
  if (hit) return hit;
  if (rejectUnsafePattern(pattern) !== null) return null;
  const re = new RegExp(pattern);
  // evict the oldest entry (a Map iterates in insertion order) rather than growing for ever
  if (patternCache.size >= MAX_CACHED_PATTERNS) {
    const oldest = patternCache.keys().next().value;
    if (oldest !== undefined) patternCache.delete(oldest);
  }
  patternCache.set(pattern, re);
  return re;
}

const ID_RE = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
const RESOURCE_TYPE_RE = /^[a-z][a-z0-9]*(_[a-z0-9]+)+$/;
// The first segment is a Terraform attribute or block name, always snake_case.
// A later segment may be a MAP KEY the user chose — `tags.Owner`,
// `tags.cost-center` — which Terraform does not case-fold, so rejecting them made
// the commonest tagging policy unauthorable. The Rego emitter quotes each segment
// (`parent["Owner"]`); the tfpolicy emitter writes a traversal (`attrs.tags.Owner`),
// which HCL accepts for this character set (identifiers may contain `-`).
const ATTRIBUTE_RE = /^[a-z_][a-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_-]*)*$/;

/** Structural errors, in the same order and wording class as the engine's. */
export function validateSpec(spec: PolicyRuleSpec): string[] {
  const errs: string[] = [];
  if (!ID_RE.test(spec.id ?? ""))
    errs.push(`id '${spec.id}' must be kebab-case (a-z, 0-9, hyphens)`);
  // typeof first: a non-string `title` (a number, an object from hand-edited JSON) used to
  // throw `spec.title?.trim is not a function` out of validation instead of returning an error
  if (typeof spec.title !== "string") errs.push("title must be a string");
  else if (!spec.title.trim()) errs.push("title is empty");
  if (typeof spec.source_requirement !== "string")
    errs.push("source_requirement must be a string — every rule must cite the prose it came from");
  else if (!spec.source_requirement.trim())
    errs.push("source_requirement is empty — every rule must cite the prose it came from");
  if (typeof spec.message !== "string") errs.push("message must be a string");
  else if (!spec.message.trim()) errs.push("message is empty");
  if (!RESOURCE_TYPE_RE.test(spec.resource_type ?? ""))
    errs.push(`resource_type '${spec.resource_type}' is not a Terraform resource type`);
  if (!ATTRIBUTE_RE.test(spec.attribute ?? ""))
    errs.push(`attribute '${spec.attribute}' is not a dotted attribute path`);
  if (!isCrosswalkTheme(spec.theme))
    errs.push(
      `theme '${spec.theme}' is not a crosswalk theme — pick one of: ${CROSSWALK_THEMES.join(", ")}`,
    );
  if (!SEVERITY_SET.has(spec.severity)) errs.push(`severity '${spec.severity}' is not a severity`);
  // REQUIRED and never defaulted (see PolicyRuleSpec.when_absent): an unset one
  // would be read as "compliant" by omission, the looser answer.
  if (spec.when_absent !== "violation" && spec.when_absent !== "compliant")
    errs.push(`when_absent '${spec.when_absent}' must be 'violation' or 'compliant'`);

  const op = spec.operator;
  if (!(POLICY_OPERATORS as readonly string[]).includes(op)) {
    errs.push(`operator '${op}' is not supported`);
    return errs;
  }
  const v = spec.value;
  if (NO_OPERAND.has(op)) {
    if (v !== undefined) errs.push(`operator '${op}' takes no value`);
  } else if (LIST_OPERAND.has(op)) {
    if (!Array.isArray(v) || v.length === 0)
      errs.push(`operator '${op}' needs a non-empty list value`);
    // an object element never equals a planned scalar, so `not_in` would never fire.
    else if (!v.every((x) => ["string", "number", "boolean"].includes(typeof x)))
      errs.push(`operator '${op}' needs a list of strings, numbers or booleans`);
  } else if (SCALAR_OPERAND.has(op)) {
    if (v === undefined || Array.isArray(v)) errs.push(`operator '${op}' needs a scalar value`);
    else if (NUMERIC_OPERAND.has(op) && typeof v !== "number")
      errs.push(`operator '${op}' needs a numeric value`);
    else if (op === "matches") {
      if (typeof v !== "string") errs.push("operator 'matches' needs a string regex");
      else {
        const unsafe = rejectUnsafePattern(v);
        if (unsafe) errs.push(unsafe);
      }
      // No fixture value can be derived from an arbitrary pattern, so the author
      // supplies both sides — otherwise the vacuity check would be guesswork.
      if (spec.example_compliant === undefined || spec.example_violating === undefined)
        errs.push(
          "operator 'matches' requires both example_compliant and example_violating (a fixture value cannot be derived from a regex)",
        );
    }
  }
  return errs;
}

/**
 * Resolve a dotted path against a planned-values object, flattening arrays: at
 * each segment an array contributes each element as a candidate parent. An empty
 * result means the path resolved to nothing — which is what `when_absent`
 * decides on.
 *
 * A list at the LEAF flattens into its elements, so an empty one yields nothing
 * and reads as absent. That is right for most operators — and Terraform plan JSON
 * renders a nested block that was not written as `[]`, so `present` and
 * `when_absent` depend on it. It is wrong for `non_empty`, whose whole question
 * is whether the list has anything in it. `keepEmptyList` keeps an empty leaf
 * list as one value (the list itself) so "present but empty" is distinct from
 * "absent"; `evaluateSpec` sets it for `non_empty` only.
 */
export function resolvePath(
  root: unknown,
  path: string,
  opts: { keepEmptyList?: boolean } = {},
): unknown[] {
  let level: unknown[] = [root];
  for (const segment of path.split(".")) {
    const next: unknown[] = [];
    for (const node of level) {
      for (const member of node !== null && Array.isArray(node) ? node : [node]) {
        if (member === null || typeof member !== "object") continue;
        // Own keys only: `tags.toString` must resolve to nothing, as it does in
        // the emitted Rego, not to an inherited Object.prototype method.
        if (!Object.hasOwn(member, segment)) continue;
        const child = (member as Record<string, unknown>)[segment];
        if (child === undefined) continue;
        next.push(child);
      }
    }
    level = next;
  }
  const out: unknown[] = [];
  for (const node of level) {
    if (opts.keepEmptyList && Array.isArray(node) && node.length === 0) {
      out.push(node);
      continue;
    }
    for (const member of Array.isArray(node) ? node : [node]) {
      if (member === null) continue;
      out.push(member);
    }
  }
  return out;
}

/** Does one resolved value satisfy the rule? Type-guarded throughout, because
 *  Rego's comparison operators order ACROSS types (`"5" >= 1` is true unguarded)
 *  and the emitted policy mirrors this function. */
export function valueSatisfies(spec: PolicyRuleSpec, value: unknown): boolean {
  const v = spec.value;
  switch (spec.operator) {
    case "equals":
      return value === v;
    case "not_equals":
      return value !== v;
    case "in":
      return Array.isArray(v) && v.some((x) => x === value);
    case "not_in":
      return Array.isArray(v) && !v.some((x) => x === value);
    // `resolvePath` has already dropped nulls, so reaching here means a real
    // value is present.
    case "present":
      return true;
    case "absent":
      return false;
    case "is_true":
      return value === true;
    case "is_false":
      return value === false;
    case "matches": {
      if (typeof value !== "string" || typeof v !== "string") return false;
      const re = compiledPattern(v);
      // A pattern that failed the safety check evaluates to "not satisfied",
      // which for `matches` means VIOLATING — the rule fires and a human reads
      // it. Treating it as satisfied would let an unsafe pattern pass everything,
      // which is the vacuous rule this module refuses on principle.
      if (!re) return false;
      return re.test(value.length > MAX_MATCH_SUBJECT ? value.slice(0, MAX_MATCH_SUBJECT) : value);
    }
    case "gte":
      return typeof value === "number" && typeof v === "number" && value >= v;
    case "lte":
      return typeof value === "number" && typeof v === "number" && value <= v;
    case "non_empty":
      if (typeof value === "string" || Array.isArray(value)) return value.length > 0;
      if (value !== null && typeof value === "object")
        return Object.keys(value as object).length > 0;
      return false;
  }
}

type SpecVerdict = { violates: boolean; reason: string };

/** Evaluate a spec against ONE resource's planned values. Universal over the
 *  resolved values: a list where one element is wrong is a violation. */
export function evaluateSpec(spec: PolicyRuleSpec, values: unknown): SpecVerdict {
  const resolved = resolvePath(values, spec.attribute, {
    keepEmptyList: spec.operator === "non_empty",
  });
  if (resolved.length === 0) {
    return spec.when_absent === "violation"
      ? {
          violates: true,
          reason: `${spec.attribute} is absent and when_absent=violation`,
        }
      : {
          violates: false,
          reason: `${spec.attribute} is absent and when_absent=compliant`,
        };
  }
  const bad = resolved.filter((v) => !valueSatisfies(spec, v));
  if (bad.length === 0)
    return {
      violates: false,
      reason: `all ${resolved.length} value(s) satisfy ${spec.operator}`,
    };
  return {
    violates: true,
    reason: `${bad.length} of ${resolved.length} value(s) fail ${spec.operator}: ${bad
      .map((v) => JSON.stringify(v))
      .join(", ")}`,
  };
}

/** A sentinel no real configuration produces. Distinctive on purpose: if it ever
 *  appears in a customer's plan output, something generated has leaked. */
const SENTINEL = "__infraweaver_fixture_noncompliant__";

function compliantValue(spec: PolicyRuleSpec): PolicyScalar {
  if (spec.example_compliant !== undefined) return spec.example_compliant;
  const v = spec.value;
  switch (spec.operator) {
    case "equals":
      return v as PolicyScalar;
    case "not_equals":
      return SENTINEL;
    case "in":
      return (v as PolicyScalar[])[0] as PolicyScalar;
    case "not_in":
      return SENTINEL;
    case "present":
    case "non_empty":
      return "infraweaver-fixture-value";
    case "is_true":
      return true;
    case "is_false":
      return false;
    case "gte":
    case "lte":
      return v as number;
    default:
      return SENTINEL;
  }
}

function violatingValue(spec: PolicyRuleSpec): PolicyScalar {
  if (spec.example_violating !== undefined) return spec.example_violating;
  const v = spec.value;
  switch (spec.operator) {
    case "equals":
      return SENTINEL;
    case "not_equals":
      return v as PolicyScalar;
    case "in":
      return SENTINEL;
    case "not_in":
      return (v as PolicyScalar[])[0] as PolicyScalar;
    case "present":
      return SENTINEL;
    case "absent":
      return "infraweaver-fixture-value";
    case "is_true":
      return false;
    case "is_false":
      return true;
    case "gte":
      return (v as number) - 1;
    case "lte":
      return (v as number) + 1;
    case "non_empty":
      return "";
    default:
      return SENTINEL;
  }
}

/** Build the nested object a dotted path implies, with `leaf` at the end. */
export function nestValue(path: string, leaf: unknown): Record<string, unknown> {
  const segs = path.split(".");
  let node: unknown = leaf;
  for (let i = segs.length - 1; i >= 0; i--) node = { [segs[i] as string]: node };
  return node as Record<string, unknown>;
}

type PolicyFixture = {
  kind: "compliant" | "violating" | "absent" | "empty";
  values: Record<string, unknown>;
  expect_violation: boolean;
};

/**
 * The fixtures every authored rule is tested against: compliant, violating and
 * absent, plus `empty` for `non_empty`. The `absent` case matters most: it is
 * both the commonest real shape (an optional block simply not written) and the
 * one a hand-written policy most often gets wrong. `empty` is its neighbour for
 * `non_empty`: the list IS there, with nothing in it, and must fail whatever
 * `when_absent` says — the one input the rule was written for.
 */
export function buildFixtures(spec: PolicyRuleSpec): PolicyFixture[] {
  const fixtures: PolicyFixture[] = [];
  // `absent` as an OPERATOR means "must not be set" — no present value can
  // satisfy it, so there is no compliant-value fixture.
  if (spec.operator !== "absent") {
    fixtures.push({
      kind: "compliant",
      values: nestValue(spec.attribute, compliantValue(spec)),
      expect_violation: false,
    });
  }
  // Symmetrically, `present` is satisfied by any value, so its only failure mode
  // is the absent case below.
  if (spec.operator !== "present") {
    fixtures.push({
      kind: "violating",
      values: nestValue(spec.attribute, violatingValue(spec)),
      expect_violation: true,
    });
  }
  if (spec.operator === "non_empty") {
    fixtures.push({
      kind: "empty",
      values: nestValue(spec.attribute, []),
      expect_violation: true,
    });
  }
  fixtures.push({
    kind: "absent",
    values: {},
    expect_violation: spec.when_absent === "violation",
  });
  return fixtures;
}

type SelfTestCase = {
  kind: PolicyFixture["kind"];
  expected: boolean;
  actual: boolean;
  passed: boolean;
  reason: string;
};

export type SelfTestReport = {
  /** Every case behaved as its fixture demanded AND the rule denies something.
   *  Both, deliberately: a rule that agrees with all three fixtures by never
   *  firing has passed nothing. */
  passed: boolean;
  cases: SelfTestCase[];
  /** The vacuity check. A rule that denies nothing is not a rule. */
  denies_something: boolean;
};

export function selfTestSpec(spec: PolicyRuleSpec): SelfTestReport {
  const cases: SelfTestCase[] = [];
  for (const fixture of buildFixtures(spec)) {
    const verdict = evaluateSpec(spec, fixture.values);
    cases.push({
      kind: fixture.kind,
      expected: fixture.expect_violation,
      actual: verdict.violates,
      passed: verdict.violates === fixture.expect_violation,
      reason: verdict.reason,
    });
  }
  const denies_something = cases.some((c) => c.actual);
  return {
    passed: cases.every((c) => c.passed) && denies_something,
    cases,
    denies_something,
  };
}

/** The fully-qualified rule id, matching the engine's `authoredRuleId`. */
export const AUTHORED_RULE_PREFIX = "policy";
export function authoredRuleId(id: string): string {
  return `${AUTHORED_RULE_PREFIX}:${id}`;
}
