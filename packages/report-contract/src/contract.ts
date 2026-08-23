/**
 * The whole contract as one value, and the exact bytes each repo commits.
 *
 * WHY A SERIALISER AND NOT JUST TYPES. The two repos already carry a byte-copied
 * `contracts/report-wire.json` with a test on each side that compares its own
 * copy to the sibling's when checked out. That mechanism is genuinely good — it
 * fails in an isolated CI run rather than only when both trees are present — and
 * it works for a repo that cannot take a dependency on this package. The Cloud
 * is exactly that repo today: it consumes no `@infraweaver-io/*` package at all,
 * and giving it one is a registry-auth change, not a code change.
 *
 * So this package does not replace the fixture, it BECOMES ITS SOURCE. The
 * declarations here are the truth; {@link contractJson} regenerates the file;
 * the existing byte-compare tests keep working unchanged. A repo that has
 * adopted the package asserts against the exported values directly, and a repo
 * that has not still gets a fixture nobody hand-edits.
 *
 * FIELD NAMES ARE PART OF THE CONTRACT, and the quietest part. A renamed field
 * does not fail anything: the value simply stops arriving, and the dashboard
 * shows a blank column, which a reader takes to mean "nothing to report" rather
 * than "we lost the wire". Listing them makes the rename fail loudly instead.
 */

import {
  ASSESSABILITIES,
  CATEGORIES,
  EQUIVALENCE_VERDICTS,
  POSTURES,
  RUN_MODES,
  RUN_STATUSES,
  SEVERITIES,
  SUPPRESSION_SOURCES,
} from "./enums.ts";
import { CONTROL_IDS } from "./controls.ts";
import { WIRE_LIMITS } from "./limits.ts";

/** Every key each object on the wire may carry, sorted the way it is emitted. */
export const WIRE_FIELDS = Object.freeze({
  report: [
    "commit_sha",
    "posture",
    "ce_score",
    "prs_open",
    "findings",
    "proven_fixes",
    "proven_transforms",
    "orphan_native_skips",
    "run",
  ],
  run: [
    "run_number",
    "external_run_id",
    "mode",
    "pr_number",
    "trigger",
    "status",
    "duration_ms",
    "engine_crosswalk_version",
    "refactor",
  ],
  finding: [
    "concern_id",
    "concern_key",
    "source",
    "rule_id",
    "severity",
    "category",
    "assessability",
    "evidence",
    "file",
    "line",
    "code_snippet",
    "remediation_hint",
    "doc_url",
    "compliance",
    "risk_score",
    "suppressed",
    "suppression_reason",
    "suppression_source",
    "suppression_expires",
  ],
  refactor: [
    "equivalence_verdict",
    "proposed_unproven",
    "moved_block_count",
    "uncovered_moves",
    "module_source",
    "module_version",
  ],
  proven_fix: [
    "finding_type",
    "source",
    "canonical_class",
    "category",
    "title",
    "description",
    "remediation_hint",
    "before_example",
  ],
  proven_transform: ["transform_id", "provider", "from_major", "to_major"],
  // `rule`, not `rule_id` — a native skip names the tool's own directive, which
  // is not namespaced the way a finding's rule id is.
  orphan_native_skip: ["file", "line", "tool", "rule", "reason", "expires"],
} as const);

/** The contract version. Bumped only when the SHAPE changes — adding a value to
 *  an existing enum is not a version event, restructuring the document is. */
export const CONTRACT_VERSION = 1;

const CONTRACT_COMMENT =
  "Cross-repo contract for POST /api/repo/{owner}/{repo}/report. GENERATED from " +
  "@infraweaver-io/report-contract (`contractJson()`) — do not hand-edit; change the package and " +
  "regenerate both repos' copies. Committed in BOTH infraweaver-action and infraweaver-ui; each " +
  "side's test reads its own copy and byte-compares with the sibling when it is checked out. " +
  "Apply the Cloud side FIRST — the server rejects a value its enum does not carry.";

const CONTROL_IDS_COMMENT =
  "Every control id the engine can put in a finding's `compliance[]`, and therefore every id the " +
  "Cloud pack must be able to resolve. This is the ACTUAL join key: the framework registry is " +
  "pinned one level above it, so until this list existed an id the Cloud did not carry passed " +
  "every test on both sides — and a finding evidencing no control makes that control read as " +
  "passed. The engine's test asserts its emittable set equals this list exactly; the Cloud's " +
  "asserts every entry resolves in CROSSWALK_PACK. Apply the Cloud side FIRST, as with the enums.";

const LIMITS_COMMENT =
  "The engine truncates to these before sending; the Cloud rejects above them. An engine cap " +
  "ABOVE the Cloud's would 400 the whole snapshot.";

/** The contract as a plain, JSON-serialisable document. */
export function reportWireContract(): Record<string, unknown> {
  return {
    $comment: CONTRACT_COMMENT,
    version: CONTRACT_VERSION,
    enums: {
      posture: [...POSTURES],
      run_status: [...RUN_STATUSES],
      run_mode: [...RUN_MODES],
      severity: [...SEVERITIES],
      category: [...CATEGORIES],
      assessability: [...ASSESSABILITIES],
      suppression_source: [...SUPPRESSION_SOURCES],
      equivalence_verdict: [...EQUIVALENCE_VERDICTS],
    },
    $control_ids_comment: CONTROL_IDS_COMMENT,
    control_ids: [...CONTROL_IDS],
    fields: Object.fromEntries(
      Object.entries(WIRE_FIELDS).map(([k, v]) => [k, [...v]]),
    ),
    limits: { $comment: LIMITS_COMMENT, ...WIRE_LIMITS },
  };
}

/**
 * The exact file contents each repo commits as `contracts/report-wire.json`.
 *
 * Two-space indent and a trailing newline, matching what is already checked in —
 * the byte-compare tests are literal, so the formatting IS the contract as much
 * as the values are.
 */
export function contractJson(): string {
  return `${JSON.stringify(reportWireContract(), null, 2)}\n`;
}
