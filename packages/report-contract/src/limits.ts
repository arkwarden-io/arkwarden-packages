/**
 * The caps the engine truncates to and the Cloud rejects above.
 *
 * ONE NUMBER PER FIELD, shared, because the failure mode of two numbers is
 * asymmetric and ugly. An engine cap ABOVE the Cloud's does not clip one field —
 * the request fails validation, and since a report is a whole snapshot rather
 * than a delta, the entire run's findings are lost rather than truncated. An
 * engine cap BELOW the Cloud's is merely wasteful, silently shipping less than
 * the server would have taken.
 *
 * These are counts of ITEMS for the collections and of CHARACTERS for the text
 * fields. Characters rather than bytes: the Cloud's column limits are declared
 * in characters and the engine truncates a JavaScript string, so counting bytes
 * on one side would refuse content the other side would have accepted the moment
 * a customer's evidence contained a non-ASCII character.
 */

export const WIRE_LIMITS = Object.freeze({
  /** findings per report — the rest are dropped, worst-first order preserved. */
  findings: 2000,
  proven_fixes: 500,
  proven_transforms: 200,
  orphan_native_skips: 500,
  /** control ids per finding. */
  compliance_per_finding: 64,
  rule_id: 256,
  evidence: 2000,
  file: 1024,
  code_snippet: 2000,
  remediation_hint: 2000,
  doc_url: 2048,
  suppression_reason: 500,
  suppression_expires: 32,
  /** rows per standards-report list (conventions, violations, departures,
   *  conforming, inconclusive). The rule set is fixed and small, so a list at
   *  this cap means something is wrong upstream rather than a large estate. */
  standards_rows: 100,
  /** any standards-report text: a title, an evidence sentence, an inconclusive
   *  reason, the coverage-gap note. A rule row's `first.file` uses `file`. */
  standards_text: 1000,
  /** introduced findings listed in a review run's `run.review` block. The block
   *  is a summary of the PR's delta, not a second findings snapshot; its counts
   *  stay exact when the list is cut. */
  review_findings: 50,
  /** a review finding's resource address. */
  review_resource: 512,
  /** the posted GitHub review's html url. */
  review_url: 2048,
  /** a commit sha, base or head. */
  review_sha: 64,
} as const);

/** The character a truncated field ends with, so a reader can tell. */
export const TRUNCATION_MARKER = "…";

/**
 * Truncate `text` to a cap, LEAVING A MARKER that truncation happened. Returns
 * the input untouched when it already fits, so the common path allocates
 * nothing, and the result is never longer than `max`.
 *
 * The marker is the point, and this function used to omit it. Clipping silently
 * makes a truncated evidence string read as the whole finding — the same class
 * of quiet wrongness the caps exist to prevent, since nothing downstream can
 * tell a 2000-character finding that fit from one that lost its tail. The engine
 * noticed on adoption and kept its own marked copy rather than take this one; the
 * marker moved here so there is one truncation semantic again.
 *
 * What is never acceptable is letting an over-long field fail the whole snapshot,
 * which is what happens without any truncation at all. Pure.
 */
export function capWire(text: string, max: number): string {
  if (text.length <= max) return text;
  // A cap with no room for the marker cannot carry one; clipping bare still
  // beats returning something longer than the server will accept.
  if (max < TRUNCATION_MARKER.length) return text.slice(0, Math.max(0, max));
  let cut = max - TRUNCATION_MARKER.length;
  // `slice` counts UTF-16 units, so a cut can land between the two halves of a surrogate
  // pair and leave a lone high surrogate before the marker. That string is not well formed,
  // and Postgres rejects it in JSON, which would lose the whole snapshot the cap exists to
  // save. Step back one unit so the pair is dropped whole.
  if (cut > 0 && isHighSurrogate(text.charCodeAt(cut - 1))) cut--;
  return text.slice(0, cut) + TRUNCATION_MARKER;
}

function isHighSurrogate(unit: number): boolean {
  return unit >= 0xd800 && unit <= 0xdbff;
}
