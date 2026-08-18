/**
 * The evidence ENVELOPE — the product-independent frame around a signed
 * compliance artifact: who produced it, what it describes, how it is signed,
 * and what the posture excludes because a human accepted it.
 *
 * What this module deliberately does NOT own is the statement payload. Which
 * sections a bundle carries (control statements, cost, drift, refactor…) and
 * their exact serialised field order are product decisions — the field order is
 * part of the signed bytes, so it lives in the product's own object literal,
 * next to the product types that fill it. The package supplies the frame and
 * the disciplines; the host composes the bundle.
 *
 * Two disciplines are encoded here rather than documented and hoped for:
 *
 * - **Honest-unsigned.** An envelope records `signature: null` explicitly when
 *   no key is configured — never omits the field. An absent field is ambiguous
 *   ("unsigned" vs "this version didn't record it"); an explicit null is not.
 * - **Always-present suppressions.** `buildSuppressionSummary` is emitted even
 *   with `count: 0`, so a genuinely clean repo and a quiet one are
 *   distinguishable from the signed bytes alone. A posture that excludes thirty
 *   accepted findings must not sign identically to one that excludes none.
 */

import type { SignatureMetadata } from "./signing.ts";

/**
 * WHO produced this evidence. Naming the engine is not enough — a poisoned
 * scanner produces poisoned findings under a clean engine version (the Trivy
 * v0.69.4 compromise, GHSA-69fq-xp46-6x23), so the record covers the whole
 * acting chain: the model that drove the agent, the runtime, and the exact
 * tool builds an integrity gate observed before executing them. Nothing here
 * is fabricated: a tool that never ran is simply absent, and an unresolved
 * model is null.
 */
export interface EvidenceProvenance {
  /** resolved model specifier that drove the agent, or null (auto/unknown). */
  model: string | null;
  /** the Node.js runtime the engine executed on (`process.version`). */
  node: string;
  /** exact tool versions probed by an integrity gate before execution —
   * only tools that actually ran this session appear. */
  scanners: { tool: string; version: string | null }[];
}

/** What the evidence describes: the scanned tree and its git coordinates. */
export interface EvidenceSubject {
  scanned_dir: string;
  repo?: string | undefined;
  ref?: string | undefined;
  commit?: string | undefined;
}

/**
 * The shared envelope fields every evidence bundle carries. A product's bundle
 * type extends this with its own statement sections; the serialised field
 * order remains the product's responsibility (see the module note).
 */
export interface EvidenceEnvelope<Schema extends string = string> {
  /** the product's own versioned schema id (e.g. `acme-evidence/v0.9`). */
  schema: Schema;
  /** caller-supplied ISO timestamp — kept out of any builder so bundle
   * construction stays pure and the same inputs produce the same bytes. */
  generated_at: string;
  tool: { name: string; version: string };
  provenance: EvidenceProvenance;
  subject: EvidenceSubject;
  /** what the posture excludes because a human accepted it — ALWAYS present,
   * including `count: 0` (see the module note). */
  suppressions: EvidenceSuppressionSummary;
  /** signing metadata, or an explicit null when unsigned — never absent. */
  signature: SignatureMetadata | null;
  disclaimer: string;
}

/**
 * One silenced finding: what was suppressed, where, why (a reason is mandatory
 * everywhere), by which mechanism, and until when.
 */
export interface EvidenceSuppressionRecord {
  rule_id: string;
  severity: string;
  file: string;
  line?: number | null | undefined;
  /** mandatory everywhere; carries a `[via <tool> skip]` marker when the
   *  directive was another tool's rather than the pipeline's own. */
  reason: string;
  /** `inline` = a directive in the source file; `policy` = the host's policy file. */
  source: string;
  /** ISO date the waiver lapses, or null for an open-ended one. */
  expires: string | null;
}

export interface EvidenceSuppressionSummary {
  /** how many findings this bundle's posture excludes. 0 ⇒ nothing silenced. */
  count: number;
  /** count by mechanism (`inline` / `policy`) — how the silencing was applied. */
  by_source: Record<string, number>;
  /** open-ended waivers — the ones with no review date. */
  never_expire: number;
  entries: EvidenceSuppressionRecord[];
  asserts: string;
  does_not_assert: string;
}

/**
 * The waiver record `buildSuppressionSummary` reads. Structural on purpose:
 * a host's own waiver type (with a narrower `severity` / `source` union) is
 * assignable without a cast or an adapter.
 */
export interface SuppressionWaiver {
  rule_id: string;
  severity: string;
  file: string;
  line: number | null;
  reason: string;
  source: string;
  expires: string | null;
}

/**
 * Build the suppression summary (pure). Unlike a product's optional sections,
 * this block is **always present** — including with `count: 0`. An omitted
 * section would be ambiguous ("nothing silenced" vs "this version didn't
 * record it"), and the whole point is that a reader can tell a clean repo from
 * a quiet one without having to trust that we'd have mentioned it.
 */
export function buildSuppressionSummary(
  waivers: ReadonlyArray<SuppressionWaiver>,
): EvidenceSuppressionSummary {
  const by_source: Record<string, number> = {};
  let never_expire = 0;
  for (const w of waivers) {
    by_source[w.source] = (by_source[w.source] ?? 0) + 1;
    if (!w.expires) never_expire++;
  }
  return {
    count: waivers.length,
    by_source,
    never_expire,
    entries: waivers.map((w) => ({
      rule_id: w.rule_id,
      severity: w.severity,
      file: w.file,
      line: w.line,
      reason: w.reason,
      source: w.source,
      expires: w.expires ?? null,
    })),
    asserts:
      waivers.length === 0
        ? "no finding was suppressed — the posture above covers everything the scanners reported."
        : `${waivers.length} finding(s) were excluded from the posture above by an explicit, ` +
          "reasoned suppression. Each is listed with its reason, source and expiry.",
    does_not_assert:
      "that a suppressed finding was fixed, or that its acceptance was correct — a waiver records " +
      "a human decision, not a remediation. An expired waiver resurfaces the finding on the next " +
      "run. An entry whose reason carries a `[via <tool> skip]` marker came from another scanner's " +
      "own inline directive: honoured here, but neither authored nor reviewed here.",
  };
}
