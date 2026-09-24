/**
 * The whole contract as one value, and the exact bytes each repo commits.
 *
 * WHY A RUNTIME DOCUMENT AND NOT JUST TYPES. Both repos' contract tests ITERATE
 * this document — over the enums, the field groups and the caps — so a value
 * added on one side is probed on the other without either test being edited. A
 * type cannot be enumerated at run time, and a test that names each enum by hand
 * goes quietly stale the moment one is added.
 *
 * `contracts/report-wire.json` is gone from both repos: a committed copy beside
 * the package that produces it is exactly the second source of truth the fixture
 * existed to prevent.
 *
 * FIELD NAMES ARE PART OF THE CONTRACT, and the quietest part. A renamed field
 * does not fail anything: the value simply stops arriving, and the dashboard
 * shows a blank column, which a reader takes to mean "nothing to report" rather
 * than "we lost the wire". Listing them makes the rename fail loudly instead.
 */

import { CONTROL_IDS } from "./controls.ts";
import {
  ASSESSABILITIES,
  CATEGORIES,
  CONVENTION_VERDICTS,
  EQUIVALENCE_VERDICTS,
  POSTURES,
  RUN_MODES,
  RUN_STATUSES,
  SEVERITIES,
  STANDARDS_BANDS,
  SUPPRESSION_SOURCES,
} from "./enums.ts";
import { WIRE_LIMITS } from "./limits.ts";

/** Every key each object on the wire may carry, sorted the way it is emitted.
 *  Reached by consumers through {@link reportWireContract}'s `fields`, which is
 *  what their contract tests iterate. */
const WIRE_FIELDS = Object.freeze({
  report: [
    "commit_sha",
    "posture",
    "ce_score",
    "prs_open",
    "findings",
    "proven_fixes",
    "proven_transforms",
    "orphan_native_skips",
    "standards_report",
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
  // The standards report: what conventions a repository follows, where it
  // departs from them, and what is already conforming. `conforming` and
  // `inconclusive` are separate groups on purpose. A rule that could not run is
  // never a rule that ran clean, so the two lists must not share a row shape a
  // consumer could merge. `coverage_gap` is present only when the tree walk was
  // cut short, and in that case every count is a floor.
  standards_report: [
    "conventions",
    "violations",
    "convention_departures",
    "conforming",
    "inconclusive",
    "coverage_gap",
    "summary",
  ],
  standards_summary: [
    "violations",
    "convention_departures",
    "conforming",
    "inconclusive",
    "applicable_rules",
    "files_scanned",
    "complete",
    "clean",
  ],
  standards_convention: ["id", "title", "verdict", "adopted", "total", "evidence"],
  // One row per rule, used for both violations and convention departures.
  // `first` is where to start reading.
  standards_rule: ["rule", "title", "band", "count", "first"],
  standards_location: ["file", "line"],
  standards_conforming: ["rule", "title"],
  standards_inconclusive: ["rule", "title", "reason"],
} as const);

/** The contract version. Bumped only when the SHAPE changes — adding a value to
 *  an existing enum is not a version event, restructuring the document is. */
const CONTRACT_VERSION = 1;

const CONTRACT_COMMENT =
  "Cross-repo contract for POST /api/repo/{owner}/{repo}/report, built at run time from " +
  "@infraweaver-io/report-contract. Both infraweaver-action and infraweaver-ui read it from the " +
  "installed package — there is no committed copy to hand-edit. Apply the Cloud side FIRST — the " +
  "server rejects a value its enum does not carry.";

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
      convention_verdict: [...CONVENTION_VERDICTS],
      standards_band: [...STANDARDS_BANDS],
    },
    $control_ids_comment: CONTROL_IDS_COMMENT,
    control_ids: [...CONTROL_IDS],
    fields: Object.fromEntries(Object.entries(WIRE_FIELDS).map(([k, v]) => [k, [...v]])),
    limits: { $comment: LIMITS_COMMENT, ...WIRE_LIMITS },
  };
}
