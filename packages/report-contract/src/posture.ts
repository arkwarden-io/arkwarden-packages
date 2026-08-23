/**
 * The two derivations both ends of the wire run over the same findings.
 *
 * These are here for a specific reason: each was implemented twice, and the two
 * copies had already drifted apart in a way no test could see. The engine
 * derived posture from `!suppressed`; the Cloud derived it from
 * `assessability === "fail" && !suppressed`. They agreed only by accident — the
 * engine was not sending `assessability` at all, so the Cloud's schema default
 * made its extra predicate a no-op. The moment the engine started sending the
 * real value, the same snapshot would have carried two different postures with
 * no way to tell which a customer was looking at.
 *
 * The wire contract could not catch that. It pins enums, field names and caps —
 * the SYNTAX of the message — and two functions computing different answers from
 * the same well-formed message is a semantic disagreement. Sharing the function
 * is the only thing that actually settles it.
 */

import {
  type Assessability,
  ASSESSABILITIES,
  type Posture,
  type Severity,
} from "./enums.ts";

/** The minimum a finding must carry to be scored. Deliberately structural rather
 *  than the full wire type: the engine scores its own concerns before they are
 *  ever mapped onto findings, and requiring the whole shape would have forced it
 *  to build one just to ask this question. */
export interface ScorableFinding {
  severity: Severity;
  assessability: Assessability;
  suppressed?: boolean | undefined;
}

/** Severities that make a repo's posture action-required rather than advisory. */
const ACTIONABLE: ReadonlySet<Severity> = new Set<Severity>(["critical", "high"]);

/**
 * Repo posture from a finding set.
 *
 * OPEN means `fail` AND not suppressed. The `fail` half is not decoration: a
 * `not-code-verifiable` finding is one the engine has deliberately refused to
 * call a proven violation, and counting it as failing would announce
 * `action-required` for something we said in the same breath that code cannot
 * decide. `inconclusive` is excluded on the mirror-image reasoning — it is a
 * check that did not run, and a gap is not a violation.
 *
 * Neither exclusion makes those findings invisible: they still ride on the wire,
 * still appear in the dashboard, and still reach the control rollup below, where
 * `inconclusive` and `not-code-verifiable` are ranked ABOVE `pass` precisely so
 * they cannot be mistaken for one. Posture is the "is there something to act on
 * right now" signal, and that is a narrower question. Pure.
 */
export function derivePosture(findings: readonly ScorableFinding[]): Posture {
  let open = 0;
  let actionable = false;
  for (const f of findings) {
    if (f.assessability !== "fail" || f.suppressed) continue;
    open++;
    if (ACTIONABLE.has(f.severity)) actionable = true;
  }
  if (open === 0) return "clean";
  return actionable ? "action-required" : "advisory";
}

/**
 * Priority for rolling a control's evidence up into ONE verdict: the first
 * status present wins.
 *
 * WORST-FIRST, and the interesting part is where the two honesty statuses sit.
 * Both rank above `pass`, so a control whose only evidence is "we could not
 * check" never renders as satisfied. That is the whole reason the taxonomy has
 * five values instead of a boolean, and putting `pass` anywhere but last would
 * throw it away.
 */
export const VERDICT_PRIORITY: readonly Assessability[] = [
  "fail",
  "inconclusive",
  "not-code-verifiable",
  "not-applicable",
  "pass",
] as const;

const KNOWN: ReadonlySet<string> = new Set<string>(ASSESSABILITIES);

/**
 * Coerce arbitrary text to a known status. An unrecognised value becomes
 * `inconclusive`, NEVER `pass` — a value we do not understand is a gap in what
 * we know, and the one reading it must never be able to mistake that for
 * evidence of compliance. Pure.
 */
export function coerceAssessability(value: string): Assessability {
  return KNOWN.has(value) ? (value as Assessability) : "inconclusive";
}

/** Worst-status-wins rollup over one control's evidence. Pure. */
export function rollupVerdict(statuses: readonly string[]): Assessability {
  const coerced = statuses.map(coerceAssessability);
  for (const v of VERDICT_PRIORITY) {
    if (coerced.includes(v)) return v;
  }
  // No evidence at all. Reporting `pass` here would be the exact failure the
  // priority order above exists to prevent, one level up.
  return "inconclusive";
}
