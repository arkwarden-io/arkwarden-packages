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
  IMPORT_OUTCOMES,
  MODEL_SOURCES,
  POSTURES,
  REVIEW_GATE_VERDICTS,
  type ReviewGateVerdict,
  RUN_MODES,
  RUN_STATUSES,
  RUNNER_KINDS,
  SEVERITIES,
  type Severity,
  STANDARDS_BANDS,
  SUPPRESSION_SOURCES,
} from "./enums.ts";
import { WIRE_LIMITS } from "./limits.ts";

/** One finding a pull request introduced, as listed in {@link ReviewBlock}. */
export type ReviewFinding = {
  rule_id: string;
  severity: Severity;
  file: string;
  resource?: string;
};

/** The optional `run.engine` block: which program produced the report, and its version. */
export type RunEngine = {
  name: string;
  version: string;
};

/**
 * One entry of the optional `run.providers` list: a Terraform or OpenTofu provider the run
 * used and the version it resolved, read from the lock file. `source` is a lowercase registry
 * address (`host/namespace/type`), `version` the exact version string.
 */
export type RunProvider = {
  source: string;
  version: string;
};

/**
 * A registry address: lowercase `host/namespace/type`, the host optionally with a port. It is
 * a shape check, not a lookup, so an address the registry does not carry still passes.
 */
export const PROVIDER_SOURCE_PATTERN =
  /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?(?::\d{1,5})?\/[a-z0-9][a-z0-9_-]*\/[a-z0-9][a-z0-9_-]*$/;

/**
 * Read `run.providers` from an untrusted value. The run dimensions are advisory, so a value
 * the contract does not accept is DROPPED and never rejects the report: a non-array is
 * `undefined`, an entry that is not an object or whose `source` or `version` is missing,
 * not a string, over its cap or (for `source`) not a registry address is skipped, and any
 * other key on an entry is not carried. The first `WIRE_LIMITS.run_providers` valid entries
 * are kept. When none is valid the result is `undefined`, so the field is omitted rather than
 * sent as an empty list. Pure.
 */
export function sanitizeRunProviders(value: unknown): RunProvider[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const kept: RunProvider[] = [];
  for (const entry of value) {
    if (kept.length >= WIRE_LIMITS.run_providers) break;
    if (typeof entry !== "object" || entry === null) continue;
    const { source, version } = entry as Record<string, unknown>;
    if (
      typeof source !== "string" ||
      source.length > WIRE_LIMITS.provider_source ||
      !PROVIDER_SOURCE_PATTERN.test(source)
    )
      continue;
    if (
      typeof version !== "string" ||
      version.length === 0 ||
      version.length > WIRE_LIMITS.provider_version
    )
      continue;
    kept.push({ source, version });
  }
  return kept.length > 0 ? kept : undefined;
}

/**
 * The optional `run.review` block a pull-request review run reports: what the
 * PR introduced, resolved and left unchanged, measured base against head, and
 * what the review posted. It is PR-scoped, so a consumer must never fold it into
 * the repository's findings or posture. Every count is a non-negative integer.
 * `introduced_findings` is capped at `WIRE_LIMITS.review_findings`, while
 * `introduced` stays the true count. The PR itself is the run's `pr_number`.
 * A run on a branch (no `pr_number`) reports the block too, for its `gate`: it
 * is what a branch's latest status reads.
 */
export type ReviewBlock = {
  base_sha: string;
  head_sha: string;
  introduced: number;
  resolved: number;
  unchanged: number;
  /** Null when the gate was not evaluated, `inconclusive` when it could not
   *  reach a verdict — never read either as a pass. */
  gate: ReviewGateVerdict | null;
  comments_posted: number;
  comments_withheld: number;
  suggestions_proven: number;
  suggestions_unproven: number;
  review_url?: string;
  introduced_findings: ReviewFinding[];
};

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
    "model",
    "action_version",
    "harness",
    "model_source",
    "model_provider",
    "runner_kind",
    "runner_os",
    "status",
    "duration_ms",
    "engine_crosswalk_version",
    "engine",
    "providers",
    // The sources whose findings the report may be missing: one that did not run, read only part of
    // the repository, or had findings cut. `[]` says every source was read in full; absent says the
    // program did not state it. A report without it must not be read as complete.
    "incomplete_sources",
    "refactor",
    "review",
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
    "description",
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
    "uid",
    "resource_uid",
    "import_outcome",
  ],
  // The program that produced the report and its version, e.g. ArkWarden Scan's
  // `{ name: "arkwarden-scan", version }`. A consumer must not read a missing
  // block as any particular producer.
  engine: ["name", "version"] as const satisfies readonly (keyof RunEngine)[],
  // One provider the run used. `run.providers` is a list of these, capped at
  // `WIRE_LIMITS.run_providers`; a consumer drops an entry it cannot read.
  provider: ["source", "version"] as const satisfies readonly (keyof RunProvider)[],
  refactor: [
    "equivalence_verdict",
    "proposed_unproven",
    "moved_block_count",
    "uncovered_moves",
    "module_source",
    "module_version",
  ],
  // A pull-request review run's delta, base against head. `satisfies` keeps the
  // list and the exported type from naming different keys.
  review: [
    "base_sha",
    "head_sha",
    "introduced",
    "resolved",
    "unchanged",
    "gate",
    "comments_posted",
    "comments_withheld",
    "suggestions_proven",
    "suggestions_unproven",
    "review_url",
    "introduced_findings",
  ] as const satisfies readonly (keyof ReviewBlock)[],
  review_finding: [
    "rule_id",
    "severity",
    "file",
    "resource",
  ] as const satisfies readonly (keyof ReviewFinding)[],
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
  "Contract for POST /api/repo/{owner}/{repo}/report, built at run time from " +
  "@arkwarden/report-contract. Producers and the server both read it from the installed " +
  "package — there is no committed copy to hand-edit. Update the server side FIRST — the " +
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
      review_gate: [...REVIEW_GATE_VERDICTS],
      import_outcome: [...IMPORT_OUTCOMES],
      model_source: [...MODEL_SOURCES],
      runner_kind: [...RUNNER_KINDS],
    },
    $control_ids_comment: CONTROL_IDS_COMMENT,
    control_ids: [...CONTROL_IDS],
    fields: Object.fromEntries(Object.entries(WIRE_FIELDS).map(([k, v]) => [k, [...v]])),
    limits: { $comment: LIMITS_COMMENT, ...WIRE_LIMITS },
  };
}
