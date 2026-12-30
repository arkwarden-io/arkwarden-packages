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
import { createContext, Script } from "node:vm";
import { CROSSWALK_THEMES, isCrosswalkTheme } from "@arkwarden/crosswalk/themes";
import { SEVERITIES, type Severity } from "@arkwarden/report-contract/enums";
import { POLICY_OPERATORS, type PolicyOperator } from "./operators.ts";

// The operator vocabulary lives in `./operators`, which imports nothing, so a client bundle can
// take it without this module's `node:vm`. Re-exported here for the callers that already do.
export { POLICY_OPERATORS, type PolicyOperator };

/** Membership probe for the severity vocabulary — `severity` arrives from an
 *  authored spec, so it is a runtime value, not a checked type. */
const SEVERITY_SET: ReadonlySet<string> = new Set(SEVERITIES);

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

// The single definition: the Cloud and the engine (`policyAuthor.ts`) both import it
// from this package, so the Cloud gate cannot accept a spec the engine would refuse.
/**
 * Bounds on a `matches` pattern, and why a compile check is not enough.
 *
 * The pattern reaches us from a rule author and the subject is a planned value
 * from a customer repository, so neither half of `new RegExp(v).test(value)` is
 * ours. `(a+)+$` compiles perfectly and backtracks exponentially; V8 has no
 * regex timeout and no backtracking budget. On a server that is worse than in
 * the engine: a server worker is shared, so one such pattern stops serving
 * every tenant it is handling, not one Action run.
 *
 * NOT A PROOF, SO A BUDGET. Whether an arbitrary pattern backtracks catastrophically
 * is not a question a syntactic check settles (`^.*.*.*.*x$` has no group at all), and
 * every static rule written for it has had a bypass. Two layers instead:
 *  1. A small, sound structural refusal at AUTHORING time, where the author is told and can
 *     write something else: a quantified group whose body itself repeats or alternates, or
 *     that is repeated more than once over an unbounded quantifier (`(a+)+`, `(.*a){12}`).
 *     Not refused: a flat body that can only be matched one way, because it is cut off at
 *     a plain character the repeat cannot match or is plain text that starts differently in
 *     each alternative (`(-[a-z]+)*`, `([a-z0-9-]+\.)+`, `(a|b)+`), which is linear in RE2
 *     and does not backtrack in JavaScript either; see `isSingleWayGroupBody`.
 *  2. EVERY evaluation of a pattern in this module — the self-test and `valueSatisfies` —
 *     runs in a `node:vm` context under a hard time budget ({@link MATCH_BUDGET_MS}), which
 *     V8 enforces by interrupting the running regex. A pattern that exceeds it is refused
 *     ("too slow to evaluate"); one that exceeds it on a second try as well is remembered and
 *     not run again, so a single stall of the process does not condemn it. Enforcement itself is RE2
 *     and linear; this budget protects the JavaScript side, which has no time limit.
 * The pattern length (512) and the subject length (4096) are capped as well.
 *
 * A value the budget or the length cap stopped is not compliant and not non-compliant: it could
 * not be checked. {@link evaluateSpec} still reports it as `violates: true`, so a consumer that
 * reads only `violates` fails closed as it always did, and adds `undetermined` (see
 * {@link Undetermined}) so one that knows the field can say "could not check" instead of
 * "non-compliant". A real failure on another value of the same rule wins: the verdict is then an
 * ordinary violation with its own reason, and `undetermined` is not set.
 *
 * The engine (arkwarden-refactor `src/mcp/terraform/policyAuthor.ts`) imports this
 * check from this package rather than keeping a copy, and
 * `contracts/policy-rule-selftest.json` pins the behaviour from both sides. A change
 * here reaches the engine only when a new release of this package is published and
 * the engine's dependency is bumped. Until then the Cloud and the engine can
 * disagree, and an org could save a rule the engine refuses to emit.
 */
const MAX_PATTERN_LENGTH = 512;
/** Longest planned value a `matches` rule is run against. */
export const MAX_MATCH_SUBJECT = 4096;

/** An escape that means the same thing in a JavaScript regex and in RE2. */
const SHARED_ESCAPE = /[dDsSwWtnrfv]/;

/**
 * `{n}`, `{n,}` or `{n,m}` at the start of `rest`: whether it is a quantifier, whether it has a
 * comma, whether it has no upper bound, and its largest count.
 */
function braceQuantifier(
  rest: string,
): { length: number; ranged: boolean; unbounded: boolean; min: number; max: number } | null {
  const m = /^\{(\d+)(,(\d*))?\}/.exec(rest);
  if (!m) return null;
  const unbounded = m[2] !== undefined && m[3] === "";
  const max = unbounded ? Number.POSITIVE_INFINITY : Number(m[3] || m[1]);
  return { length: m[0].length, ranged: m[2] !== undefined, unbounded, min: Number(m[1]), max };
}

/** One unit of a group body: a character, an escape, a class or `.`, and whether it repeats without bound. */
type BodyAtom = {
  source: string;
  /** The single character it matches when it is plain text or an escaped punctuation mark. */
  literal: string | null;
  unbounded: boolean;
};

/**
 * Split the body of a group that holds no other group into alternatives of atoms, or null
 * for anything this reading does not cover (an anchor, a `?` or counted quantifier, a
 * class escape it does not know), which the caller then treats as ambiguous.
 */
function splitGroupBody(body: string): BodyAtom[][] | null {
  const branches: BodyAtom[][] = [[]];
  let i = 0;
  while (i < body.length) {
    const c = body[i] as string;
    if (c === "|") {
      branches.push([]);
      i++;
      continue;
    }
    let atom: BodyAtom;
    if (c === "\\") {
      const e = body[i + 1] ?? "";
      if (/[A-Za-z0-9]/.test(e)) {
        if (!SHARED_ESCAPE.test(e)) return null;
        atom = { source: `\\${e}`, literal: null, unbounded: false };
      } else {
        atom = { source: `\\${e}`, literal: e, unbounded: false };
      }
      i += 2;
    } else if (c === "[") {
      let j = i + 1;
      if (body[j] === "^") j++;
      while (j < body.length && body[j] !== "]") j += body[j] === "\\" ? 2 : 1;
      if (j >= body.length) return null;
      atom = { source: body.slice(i, j + 1), literal: null, unbounded: false };
      i = j + 1;
    } else if (c === ".") {
      atom = { source: ".", literal: null, unbounded: false };
      i++;
    } else if ("()^$*+?".includes(c) || braceQuantifier(body.slice(i)) !== null) {
      return null;
    } else {
      atom = { source: c, literal: c, unbounded: false };
      i++;
    }
    const q = body[i];
    if (q === "*" || q === "+") {
      atom.unbounded = true;
      i++;
    } else if (q === "?") {
      return null;
    } else if (q === "{") {
      const brace = braceQuantifier(body.slice(i));
      if (brace) {
        if (!brace.unbounded) return null;
        atom.unbounded = true;
        i += brace.length;
      }
    }
    if (body[i] === "?") i++; // lazy: the same matches in the same number of ways
    (branches[branches.length - 1] as BodyAtom[]).push(atom);
  }
  return branches;
}

/**
 * Whether a repeated group with this body can match any text in only one way, so repeating
 * it cannot backtrack exponentially even though the body repeats or alternates. Two shapes:
 *  - alternatives that are plain text and start with different characters: `(a|b)+`;
 *  - one unbounded atom between plain characters, one of which is an end that the atom can
 *    never match, so each pass of the group is cut off at a fixed place: `(-[a-z]+)*`
 *    (it starts with `-`) and `([a-z0-9-]+\.)+` (it ends with `.`).
 * `(a+)+`, `(a|aa)+`, `(.*a){12}` and `(\w+\s?)+` have no such end and stay refused.
 */
function isSingleWayGroupBody(body: string): boolean {
  const branches = splitGroupBody(body);
  if (!branches || branches.some((atoms) => atoms.length === 0)) return false;
  if (branches.length > 1) {
    const firsts = new Set<string>();
    for (const atoms of branches) {
      if (atoms.some((a) => a.literal === null || a.unbounded)) return false;
      const first = (atoms[0] as BodyAtom).literal as string;
      if (firsts.has(first)) return false;
      firsts.add(first);
    }
    return true;
  }
  const atoms = branches[0] as BodyAtom[];
  const repeated = atoms.filter((a) => a.unbounded);
  const only = repeated[0];
  if (repeated.length !== 1 || !only) return false;
  if (atoms.some((a) => a !== only && a.literal === null)) return false;
  let onlyMatches: RegExp;
  try {
    onlyMatches = new RegExp(`^(?:${only.source})$`);
  } catch {
    return false;
  }
  const first = atoms[0] as BodyAtom;
  const last = atoms[atoms.length - 1] as BodyAtom;
  return (
    (first !== only && !onlyMatches.test(first.literal as string)) ||
    (last !== only && !onlyMatches.test(last.literal as string))
  );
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
  const groups: {
    repeats: boolean;
    unbounded: boolean;
    /** Where the body starts, or -1 for a group kind whose body is not read (named, lookaround). */
    bodyStart: number;
    /** Holds another group, which a flat reading of the body cannot follow. */
    hasGroup: boolean;
  }[] = [];
  const markRepeating = () => {
    const top = groups[groups.length - 1];
    if (top) top.repeats = true;
  };
  const markUnbounded = () => {
    const top = groups[groups.length - 1];
    if (top) top.unbounded = true;
  };
  let inClass = false;
  let classStart = 0;
  // RE2 refuses a repeat count over 1000, and a repeat of a repeat over 1000 in all
  const MAX_RE2_REPEAT = 1000;
  const repeatCounts: number[] = [1];
  const countRepeat = (brace: { min: number; max: number }, nested: number): void => {
    const count = Number.isFinite(brace.max) ? brace.max : brace.min;
    if (count * nested > MAX_RE2_REPEAT)
      flag(
        `a repeat count over ${MAX_RE2_REPEAT} (RE2 refuses it, so the rule would not compile there)`,
      );
  };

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
      // JavaScript reads `[\s-a]` as three members and RE2 as an invalid range
      if (inClass && /[dDsSwW]/.test(e)) {
        const afterHyphen = pattern[i + 2] === "-" && pattern[i + 3] !== "]";
        const beforeHyphen = pattern[i - 1] === "-" && i - 1 > classStart + 1;
        if (afterHyphen || beforeHyphen)
          flag(`a class escape next to a hyphen in a character class`);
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
      classStart = i;
      const first = pattern[i + 1] === "^" ? pattern[i + 2] : pattern[i + 1];
      if (first === "]") flag("an empty character class ([] or [^])");
    } else if (c === "(") {
      const groupOpen = i;
      if (pattern[i + 1] === "?") {
        const k = pattern[i + 2];
        if (k === "=" || k === "!") flag(`lookahead (?${k}`);
        else if (k === "<" && (pattern[i + 3] === "=" || pattern[i + 3] === "!"))
          flag(`lookbehind (?<${pattern[i + 3]}`);
        i++; // the `?` introduces the group; it is not a quantifier
      }
      const open =
        pattern[groupOpen + 1] === "?"
          ? pattern[groupOpen + 2] === ":"
            ? groupOpen + 3
            : -1
          : groupOpen + 1;
      const parent = groups[groups.length - 1];
      if (parent) parent.hasGroup = true;
      groups.push({ repeats: false, unbounded: false, bodyStart: open, hasGroup: false });
      repeatCounts.push(1);
    } else if (c === ")") {
      const group = groups.pop();
      const inner = repeatCounts.pop() ?? 1;
      const rest = pattern.slice(i + 1).trimStart();
      const brace = braceQuantifier(rest);
      if (brace) countRepeat(brace, inner);
      const here = brace ? (Number.isFinite(brace.max) ? brace.max : brace.min) * inner : inner;
      repeatCounts[repeatCounts.length - 1] = Math.max(
        repeatCounts[repeatCounts.length - 1] ?? 1,
        here,
      );
      const unbounded =
        rest[0] === "*" || rest[0] === "+" || (brace?.ranged === true && brace.unbounded);
      const repeated = unbounded || (brace?.ranged ?? false) || (brace !== null && brace.max > 1);
      // `){n,m}` is refused even over a plain body, as it always was. So is a group repeated
      // more than once over an unbounded quantifier, whatever the count: `(.*a){12}`.
      const ambiguous =
        (group !== undefined && ((unbounded && group.repeats) || brace?.ranged === true)) ||
        (group?.unbounded === true && repeated);
      // a flat body that can only be matched one way is not the `(a+)+` shape, whatever repeats
      // in it: `(-[a-z]+)*`, `([a-z0-9-]+\.)+`, `(a|b)+`
      const singleWay =
        group !== undefined &&
        group.bodyStart >= 0 &&
        !group.hasGroup &&
        isSingleWayGroupBody(pattern.slice(group.bodyStart, i));
      if (ambiguous && !singleWay) nestedRepeat = true;
      if (group?.repeats || unbounded) markRepeating();
      if (group?.unbounded || unbounded) markUnbounded();
    } else if (c === "*" || c === "+" || c === "|") {
      markRepeating();
      if (c !== "|") markUnbounded();
    } else if (c === "{") {
      const brace = braceQuantifier(pattern.slice(i));
      if (brace) {
        countRepeat(brace, 1);
        const top = repeatCounts.length - 1;
        repeatCounts[top] = Math.max(
          repeatCounts[top] ?? 1,
          Number.isFinite(brace.max) ? brace.max : brace.min,
        );
        markRepeating();
        if (brace.unbounded) markUnbounded();
      }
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

/**
 * Longest a single `matches` evaluation may run. A real pattern over a value of at most
 * {@link MAX_MATCH_SUBJECT} characters takes microseconds; this is the line between "slow" and
 * "an attack", and it is loose enough that a loaded CI worker does not trip it.
 */
const MATCH_BUDGET_MS = 100;
/**
 * Longest ONE evaluation (one rule over every value it resolves) may spend in `matches` tests.
 * The per-value limit alone does not bound a rule over a long list: a pattern that stays just
 * under it on each element adds up to as much CPU as the list is long. Once the allowance is
 * spent the remaining values are not tested and count as violating.
 */
const EVALUATION_BUDGET_MS = 500;

/** What one evaluation has left, and what stopped its `matches` tests. */
interface MatchBudget {
  remainingMs: number;
  /** a test was interrupted at {@link MATCH_BUDGET_MS}, or skipped because the allowance was spent */
  slow: boolean;
  /** the allowance for the whole evaluation ran out */
  exhausted: boolean;
  /** a value longer than {@link MAX_MATCH_SUBJECT} was refused */
  tooLong: boolean;
  /** why the latest test gave no answer, or null when it answered (or was never run) */
  last: Undetermined | null;
}

function newMatchBudget(): MatchBudget {
  return {
    remainingMs: EVALUATION_BUDGET_MS,
    slow: false,
    exhausted: false,
    tooLong: false,
    last: null,
  };
}
// One context for every evaluation. Creating one costs about as much as a few thousand tests,
// and the script only reads two globals that are reset after each call. Made on the first
// evaluation, not at import, so loading this module has no side effect.
interface MatchSandbox {
  re: RegExp | null;
  subject: string;
}
let matchSandbox: { context: MatchSandbox; script: Script } | undefined;

function sandboxForMatching(): { context: MatchSandbox; script: Script } {
  matchSandbox ??= {
    context: createContext({ re: null, subject: "" } satisfies MatchSandbox) as MatchSandbox,
    script: new Script("re.test(subject)"),
  };
  return matchSandbox;
}

/** Run `re.test(subject)` under the budget: the answer, or "slow" when V8 had to interrupt it. */
function testWithinBudget(re: RegExp, subject: string, timeoutMs: number): boolean | "slow" {
  const { context, script } = sandboxForMatching();
  context.re = re;
  context.subject = subject;
  try {
    return script.runInContext(context, { timeout: timeoutMs }) as boolean;
  } catch {
    // the timeout, or anything else that stops the test from finishing (a stack overflow from
    // deep backtracking): the pattern cannot be evaluated here, which is the same refusal
    return "slow";
  } finally {
    context.re = null;
    context.subject = "";
  }
}

/**
 * Whether `pattern` matches `value`. False for an unsafe pattern, and for a value past
 * {@link MAX_MATCH_SUBJECT} or one the budget ran out on, which are reported on `budget`: the
 * emitted policy matches the WHOLE value, so a verdict computed on a prefix would call a value
 * compliant that the policy flags. Only a (pattern, value) pair that timed out is remembered — whether a pattern is
 * slow depends on the value, so a value that stalls one test must not condemn the pattern, or
 * the other values and tenants that share it.
 */
function matchWithinBudget(pattern: string, value: string, budget: MatchBudget): boolean {
  const re = compiledPattern(pattern);
  if (!re) return false;
  if (value.length > MAX_MATCH_SUBJECT) {
    budget.tooLong = true;
    budget.last = "too_long";
    return false;
  }
  if (budget.remainingMs <= 0) {
    budget.slow = budget.exhausted = true;
    budget.last = "too_slow";
    return false;
  }
  const memoKey = `${pattern}\u0000${value}`;
  if (slowTests.has(memoKey)) {
    budget.slow = true;
    budget.last = "too_slow";
    return false;
  }
  const first = timedTest(re, value, budget);
  if (first.outcome !== "slow") return first.outcome;
  // One timeout is as likely a stall of this process (a GC pause, paging, a saturated worker)
  // as a slow pattern, and the limit is wall-clock, so it cannot tell them apart. Remembering it
  // would make a pattern that answers in well under a millisecond violate for the life of the
  // process, so the test runs once more and the verdict is remembered only when that times out
  // too. A test cut short by what was left of the evaluation's allowance says nothing about the
  // value, so it is neither retried nor remembered.
  if (first.fullLimit && budget.remainingMs > 0) {
    const second = timedTest(re, value, budget);
    if (second.outcome !== "slow") return second.outcome;
    if (second.fullLimit) rememberSlow(memoKey);
  }
  budget.slow = true;
  budget.last = "too_slow";
  return false;
}

/** One test, charged to the evaluation's allowance; `fullLimit` when it had the whole per-value limit. */
function timedTest(
  re: RegExp,
  value: string,
  budget: MatchBudget,
): { outcome: boolean | "slow"; fullLimit: boolean } {
  const timeoutMs = Math.min(MATCH_BUDGET_MS, Math.ceil(budget.remainingMs));
  const started = performance.now();
  const outcome = testWithinBudget(re, value, timeoutMs);
  budget.remainingMs -= performance.now() - started;
  return { outcome, fullLimit: timeoutMs === MATCH_BUDGET_MS };
}

/**
 * Pattern and value pairs that used the whole per-value limit twice running, so a rule repeated over the same
 * value (a list that repeats it, the next evaluation of the same manifest) costs one timeout and
 * not one each. The pair is the key, never the pattern alone: slowness depends on the value, and
 * a hostile value must not make the pattern violate for the values and tenants that share it.
 */
const slowTests = new Set<string>();
const MAX_REMEMBERED_SLOW = 256;

function rememberSlow(key: string): void {
  if (slowTests.size >= MAX_REMEMBERED_SLOW) {
    const oldest = slowTests.values().next().value;
    if (oldest !== undefined) slowTests.delete(oldest);
  }
  slowTests.add(key);
}

const SLOW_PATTERN_MESSAGE = `operator 'matches' pattern is too slow to evaluate (over ${MATCH_BUDGET_MS} ms on one value, or ${EVALUATION_BUDGET_MS} ms across a rule's values) — simplify it: avoid repeats that overlap, such as \`.*.*\`, and anchor it with ^`;
const TOO_LONG_MESSAGE = `operator 'matches' cannot be checked against a value longer than ${MAX_MATCH_SUBJECT} characters, so it counts as violating`;

/**
 * Why a `matches` rule could not be checked: a test ran past its time budget (or the
 * evaluation's allowance was spent before it ran), or the value was longer than
 * {@link MAX_MATCH_SUBJECT}. Neither says anything about whether the value complies.
 */
export type Undetermined = "too_slow" | "too_long";

/**
 * The exact text of each {@link Undetermined} outcome: the `reason` of an undetermined
 * verdict, and the error `validateSpec` returns when an author's own example could not be
 * checked. `validateSpec` returns plain strings, so this is how a caller tells "pattern too
 * slow" apart from every other refusal: `errors.includes(UNDETERMINED_MESSAGES.too_slow)`.
 */
export const UNDETERMINED_MESSAGES: Readonly<Record<Undetermined, string>> = {
  too_slow: SLOW_PATTERN_MESSAGE,
  too_long: TOO_LONG_MESSAGE,
};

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
  // typeof before every regex test: RegExp.test stringifies its argument, so an array
  // `["a-b"]` passed as the id, and `["a_b"]` as the attribute, which then threw in resolvePath
  if (typeof spec.id !== "string" || !ID_RE.test(spec.id))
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
  if (typeof spec.resource_type !== "string" || !RESOURCE_TYPE_RE.test(spec.resource_type))
    errs.push(`resource_type '${spec.resource_type}' is not a Terraform resource type`);
  if (typeof spec.attribute !== "string" || !ATTRIBUTE_RE.test(spec.attribute))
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
        else {
          // one budget for both examples: a slow pattern costs one timeout per save, not two
          const budget = newMatchBudget();
          for (const example of [spec.example_compliant, spec.example_violating]) {
            if (typeof example === "string" && !budget.slow) matchWithinBudget(v, example, budget);
          }
          if (budget.slow) errs.push(SLOW_PATTERN_MESSAGE);
          if (budget.tooLong) errs.push(TOO_LONG_MESSAGE);
        }
      }
      // No fixture value can be derived from an arbitrary pattern, so the author
      // supplies both sides — otherwise the vacuity check would be guesswork.
      if (spec.example_compliant === undefined || spec.example_violating === undefined)
        errs.push(
          "operator 'matches' requires both example_compliant and example_violating (a fixture value cannot be derived from a regex)",
        );
    } else if (!["string", "number", "boolean"].includes(typeof v)) {
      // equals / not_equals compare with `===`: an object (or null) is a reference comparison in
      // the in-process verdict but a deep one in the emitted Rego, so the two would disagree
      errs.push(`operator '${op}' needs a string, number or boolean value`);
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
  return walkPath(root, path, opts).values;
}

/** {@link resolvePath}, also saying whether any block on the way did not set the path: it
 *  lacked a segment, held null there, or had an empty block list before the leaf. */
function walkPath(
  root: unknown,
  path: string,
  opts: { keepEmptyList?: boolean },
): { values: unknown[]; missing: boolean } {
  let level: unknown[] = [root];
  let missing = false;
  const segments = path.split(".");
  for (const [i, segment] of segments.entries()) {
    const next: unknown[] = [];
    for (const node of level) {
      const members = node !== null && Array.isArray(node) ? node : [node];
      // an unwritten nested block is `[]` in plan JSON. `level` holds the children of the
      // previous segment here, so an empty one is a block that is not there
      if (members.length === 0) missing = true;
      for (const member of members) {
        // Own keys only: `tags.toString` must resolve to nothing, as it does in
        // the emitted Rego, not to an inherited Object.prototype method.
        const child =
          member !== null && typeof member === "object" && Object.hasOwn(member, segment)
            ? (member as Record<string, unknown>)[segment]
            : undefined;
        if (child === undefined || (child === null && i === segments.length - 1)) missing = true;
        if (child !== undefined) next.push(child);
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
  return { values: out, missing };
}

/** Does one resolved value satisfy the rule? Type-guarded throughout, because
 *  Rego's comparison operators order ACROSS types (`"5" >= 1` is true unguarded)
 *  and the emitted policy mirrors this function. */
export function valueSatisfies(spec: PolicyRuleSpec, value: unknown): boolean {
  return satisfiesWithin(spec, value, newMatchBudget());
}

function satisfiesWithin(spec: PolicyRuleSpec, value: unknown, budget: MatchBudget): boolean {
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
      // A pattern that failed the safety check, a value too long to test, or a test that ran
      // out of its time budget evaluates to "not satisfied", which for `matches` means
      // VIOLATING — the rule fires and a human reads it. Treating it as satisfied would let
      // an unsafe pattern, or a compliant prefix, pass everything: the vacuous rule this
      // module refuses on principle.
      return matchWithinBudget(v, value, budget);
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

/** A failing value goes into the reason as written, so a value of any length would otherwise be copied into it. */
function clipForReason(text: string): string {
  return text.length > 200 ? `${text.slice(0, 200)}…` : text;
}

export type SpecVerdict = {
  /** True for a violation AND for a verdict that could not be reached (`undetermined`), so a
   *  caller that reads only this field fails closed. */
  violates: boolean;
  reason: string;
  /** Set only when no value genuinely failed and at least one could not be checked. `violates`
   *  is then true and `reason` is the matching {@link UNDETERMINED_MESSAGES} entry. When both
   *  kinds stopped values, `too_slow` is reported. */
  undetermined?: Undetermined;
};

/** Evaluate a spec against ONE resource's planned values. Universal over the
 *  resolved values: a list where one element is wrong is a violation, and with
 *  `when_absent=violation` so is one element that does not set the attribute. A value
 *  that could not be checked counts against the rule too, but is reported as
 *  {@link SpecVerdict.undetermined} unless a real failure is also present. */
export function evaluateSpec(spec: PolicyRuleSpec, values: unknown): SpecVerdict {
  const { values: resolved, missing } = walkPath(values, spec.attribute, {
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
  const budget = newMatchBudget();
  const bad: unknown[] = [];
  const unchecked: Undetermined[] = [];
  for (const v of resolved) {
    budget.last = null;
    if (satisfiesWithin(spec, v, budget)) continue;
    if (budget.last) unchecked.push(budget.last);
    else bad.push(v);
  }
  if (bad.length === 0 && missing && spec.when_absent === "violation")
    return {
      violates: true,
      reason: `${spec.attribute} is absent from at least one block and when_absent=violation`,
    };
  if (bad.length === 0 && unchecked.length === 0)
    return {
      violates: false,
      reason: `all ${resolved.length} value(s) satisfy ${spec.operator}`,
    };
  if (bad.length === 0) {
    const undetermined = unchecked.includes("too_slow") ? "too_slow" : "too_long";
    return { violates: true, reason: UNDETERMINED_MESSAGES[undetermined], undetermined };
  }
  const alsoUnchecked =
    unchecked.length > 0 ? `; ${unchecked.length} more value(s) could not be checked` : "";
  return {
    violates: true,
    reason: `${bad.length} of ${resolved.length} value(s) fail ${spec.operator}: ${bad
      .map((v) => clipForReason(JSON.stringify(v)))
      .join(", ")}${alsoUnchecked}`,
  };
}

/**
 * The two generated string values a fixture uses where the spec names none. A host puts its
 * own brand in them so a leaked one is traceable to it (a plan or a policy test that carries
 * one in a customer's repository is something generated that should not have been).
 */
export type FixtureValues = {
  /** A value no real configuration produces. Distinctive on purpose: if it ever
   *  appears in a customer's plan output, something generated has leaked. */
  sentinel?: string;
  /** A value that is set and satisfies nothing in particular (for `present`, `non_empty`, `absent`). */
  placeholder?: string;
};

const DEFAULT_SENTINEL = "__policy_fixture_noncompliant__";
const DEFAULT_PLACEHOLDER = "policy-fixture-value";

function compliantValue(spec: PolicyRuleSpec, values: FixtureValues): PolicyScalar {
  const sentinel = values.sentinel ?? DEFAULT_SENTINEL;
  if (spec.example_compliant !== undefined) return spec.example_compliant;
  const v = spec.value;
  switch (spec.operator) {
    case "equals":
      return v as PolicyScalar;
    case "not_equals":
      return sentinel;
    case "in":
      return (v as PolicyScalar[])[0] as PolicyScalar;
    case "not_in":
      return sentinel;
    case "present":
    case "non_empty":
      return values.placeholder ?? DEFAULT_PLACEHOLDER;
    case "is_true":
      return true;
    case "is_false":
      return false;
    case "gte":
    case "lte":
      return v as number;
    default:
      return sentinel;
  }
}

function violatingValue(spec: PolicyRuleSpec, values: FixtureValues): PolicyScalar {
  const sentinel = values.sentinel ?? DEFAULT_SENTINEL;
  if (spec.example_violating !== undefined) return spec.example_violating;
  const v = spec.value;
  switch (spec.operator) {
    case "equals":
      return sentinel;
    case "not_equals":
      return v as PolicyScalar;
    case "in":
      return sentinel;
    case "not_in":
      return (v as PolicyScalar[])[0] as PolicyScalar;
    case "present":
      return sentinel;
    case "absent":
      return values.placeholder ?? DEFAULT_PLACEHOLDER;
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
      return sentinel;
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
 *
 * `values` names the generated strings; without it they are brand-neutral
 * (`__policy_fixture_noncompliant__`, `policy-fixture-value`).
 */
export function buildFixtures(spec: PolicyRuleSpec, values: FixtureValues = {}): PolicyFixture[] {
  const fixtures: PolicyFixture[] = [];
  // `absent` as an OPERATOR means "must not be set" — no present value can
  // satisfy it, so there is no compliant-value fixture.
  if (spec.operator !== "absent") {
    fixtures.push({
      kind: "compliant",
      values: nestValue(spec.attribute, compliantValue(spec, values)),
      expect_violation: false,
    });
  }
  // Symmetrically, `present` is satisfied by any value, so its only failure mode
  // is the absent case below.
  if (spec.operator !== "present") {
    fixtures.push({
      kind: "violating",
      values: nestValue(spec.attribute, violatingValue(spec, values)),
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
  /** Copied from the case's verdict: the fixture could not be checked. */
  undetermined?: Undetermined;
};

export type SelfTestReport = {
  /** Every case behaved as its fixture demanded AND the rule denies something.
   *  Both, deliberately: a rule that agrees with all three fixtures by never
   *  firing has passed nothing. */
  passed: boolean;
  cases: SelfTestCase[];
  /** The vacuity check. A rule that denies nothing is not a rule. */
  denies_something: boolean;
  /** Set when any case could not be checked (`too_slow` first), so a caller can say "the
   *  pattern is too slow to check" instead of "the rule fails its own fixture". `passed` is
   *  false whenever it is set: a rule whose pattern could not be checked has not passed its
   *  self-test, whatever its other cases say. `denies_something` does not look at it. */
  undetermined?: Undetermined;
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
      ...(verdict.undetermined && { undetermined: verdict.undetermined }),
    });
  }
  const denies_something = cases.some((c) => c.actual);
  const kinds = cases.map((c) => c.undetermined);
  const undetermined = kinds.includes("too_slow")
    ? "too_slow"
    : kinds.includes("too_long")
      ? "too_long"
      : undefined;
  return {
    passed: cases.every((c) => c.passed) && denies_something && undetermined === undefined,
    cases,
    denies_something,
    ...(undetermined && { undetermined }),
  };
}

/** The fully-qualified rule id, matching the engine's `authoredRuleId`. */
export const AUTHORED_RULE_PREFIX = "policy";
export function authoredRuleId(id: string): string {
  return `${AUTHORED_RULE_PREFIX}:${id}`;
}
