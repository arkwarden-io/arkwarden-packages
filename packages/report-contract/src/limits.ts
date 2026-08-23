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
} as const);

export type WireLimit = keyof typeof WIRE_LIMITS;

/**
 * Truncate `text` to a cap. Returns the input untouched when it already fits, so
 * the common path allocates nothing.
 *
 * Truncation is SILENT by design at this layer — the caller decides whether a
 * clipped field is worth telling anyone about. What is never acceptable is
 * letting an over-long field fail the whole snapshot, which is what happens
 * without this. Pure.
 */
export function capWire(text: string, max: number): string {
  return text.length > max ? text.slice(0, max) : text;
}
