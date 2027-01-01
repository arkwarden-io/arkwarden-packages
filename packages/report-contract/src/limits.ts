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
 *
 * EVERY cap the Cloud enforces on the report wire is here (in the Cloud's
 * wire schemas), including the ones that sit on a field the
 * engine used to cap with a hand-copied literal or not at all. Where two objects
 * carry a field of the same name with DIFFERENT caps, each gets its own key
 * rather than sharing the larger: a proven fix's `remediation_hint` is 600 while
 * a finding's is 2000, and a native skip's `reason` is 2000 while a suppression's
 * is 500. `WIRE_FIELD_LIMITS` below says which key caps which field, and
 * `clipField` applies it.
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
  /** what the check looks for and why it matters, in the scanner's own words. `evidence` is what it saw. */
  finding_description: 2000,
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

  // ── a finding's other text fields ────────────────────────────────────────────
  concern_id: 128,
  concern_key: 128,
  /** the scanner that produced a finding. */
  finding_source: 64,
  /** one control id in a finding's `compliance[]`. The list's length is `compliance_per_finding`. */
  control_id: 64,
  /** a live-cloud finding's own id (a Prowler finding uid), which keys its history. Identity: the
   *  engine omits an id over this rather than clipping it, because a clipped id names another finding. */
  finding_uid: 512,
  /** the live resource's canonical cloud id (an ARN, an ARM id, a Google full name). */
  resource_uid: 2048,
  /** `risk_score` is 0 to this. */
  risk_score_max: 10,

  // ── the report and its run ───────────────────────────────────────────────────
  commit_sha: 64,
  /** `ce_score` is 0 to this. */
  ce_score_max: 100,
  run_external_id: 64,
  run_trigger: 64,
  /** the AI model the run resolved. */
  run_model: 128,
  /** `run.action_version`: the version of the Action that sent the report. */
  run_action_version: 40,
  /** `run.harness`: the agent harness that drove the run. */
  run_harness: 40,
  /** `run.model_provider`: who served the model (a provider name, never a key or an endpoint). */
  run_model_provider: 40,
  /** `run.runner_os`: the runner's operating system. */
  run_runner_os: 20,
  /** the engine crosswalk revision stamped on the run. */
  crosswalk_version: 64,
  /** `run.engine`: the name and the version of the program that produced the report. */
  engine_name: 64,
  engine_version: 64,
  /** providers listed in `run.providers`; the rest are dropped. */
  run_providers: 50,
  /** sources listed in `run.incomplete_sources`, and the length of each name. */
  run_incomplete_sources: 64,
  run_incomplete_source: 64,
  /** a provider's registry address, e.g. `registry.terraform.io/hashicorp/aws`. */
  provider_source: 200,
  provider_version: 64,
  /** `run.pr_number` is 1 to this. */
  pr_number_max: 1_000_000,
  /** a refactor run's third-party module source and version. */
  module_source: 512,
  module_version: 128,

  // ── a proven fix. Its text caps are tighter than a finding's. ────────────────
  proven_fix_type: 256,
  proven_fix_source: 64,
  proven_fix_class: 128,
  proven_fix_category: 64,
  proven_fix_title: 256,
  proven_fix_description: 600,
  /** NOT `remediation_hint` (2000): the Cloud holds a proven fix's hint to 600. */
  proven_fix_remediation_hint: 600,
  proven_fix_before_example: 2000,

  // ── a proven transform ───────────────────────────────────────────────────────
  proven_transform_id: 256,
  proven_transform_provider: 64,
  /** `from_major` and `to_major` are 0 to this. */
  proven_transform_major_max: 999,

  // ── an orphan native skip. Its `reason` is customer comment text. ───────────
  native_skip_file: 1024,
  native_skip_tool: 64,
  native_skip_rule: 256,
  /** NOT `suppression_reason` (500): a native skip's reason is held to 2000. */
  native_skip_reason: 2000,
  native_skip_expires: 32,

  /** a standards convention's id. */
  standards_convention_id: 128,

  // ── `report.code_facts`. Paths use `file`, a module's source and version `module_*`. ──
  /** module calls and databases listed; the rest are dropped. */
  code_modules: 500,
  code_databases: 500,
  /** a module call's or database's Terraform address. */
  code_address: 512,
  /** a database's resource type. */
  code_resource_type: 256,
  code_environment: 64,
  /** `line`, `value_line` and `value` are at most this, the largest Postgres `integer`. */
  code_number_max: 2_147_483_647,

  // ── the run-activity feed (a separate endpoint, same package) ────────────────
  activity_run_id: 128,
  /** events per activity POST. */
  activity_events: 50,
  activity_message: 2000,
  activity_timestamp: 64,
} as const);

/**
 * The limit key that caps each TEXT field on the wire, by field group (the
 * groups of `reportWireContract().fields`) and field. The Cloud builds its
 * `.max()` from `WIRE_LIMITS[WIRE_FIELD_LIMITS[group][field]]` and the engine
 * clips through `clipField`, so a field's cap is named once.
 *
 * Only string fields are here. A number, an enum, a boolean or an object has no
 * character cap, and a list's item cap is a `WIRE_LIMITS` key of its own
 * (`compliance_per_finding`, `review_findings`, `standards_rows`). The contract
 * test checks that every field of every group is either here or on its
 * explicit non-text list, so a new text field cannot ship uncapped.
 */
export const WIRE_FIELD_LIMITS = Object.freeze({
  report: { commit_sha: "commit_sha" },
  run: {
    external_run_id: "run_external_id",
    trigger: "run_trigger",
    model: "run_model",
    action_version: "run_action_version",
    harness: "run_harness",
    model_provider: "run_model_provider",
    runner_os: "run_runner_os",
    engine_crosswalk_version: "crosswalk_version",
  },
  finding: {
    concern_id: "concern_id",
    concern_key: "concern_key",
    uid: "finding_uid",
    resource_uid: "resource_uid",
    source: "finding_source",
    rule_id: "rule_id",
    evidence: "evidence",
    description: "finding_description",
    file: "file",
    code_snippet: "code_snippet",
    remediation_hint: "remediation_hint",
    doc_url: "doc_url",
    suppression_reason: "suppression_reason",
    suppression_expires: "suppression_expires",
  },
  engine: { name: "engine_name", version: "engine_version" },
  provider: { source: "provider_source", version: "provider_version" },
  refactor: { module_source: "module_source", module_version: "module_version" },
  review: { base_sha: "review_sha", head_sha: "review_sha", review_url: "review_url" },
  review_finding: { rule_id: "rule_id", file: "file", resource: "review_resource" },
  proven_fix: {
    finding_type: "proven_fix_type",
    source: "proven_fix_source",
    canonical_class: "proven_fix_class",
    category: "proven_fix_category",
    title: "proven_fix_title",
    description: "proven_fix_description",
    remediation_hint: "proven_fix_remediation_hint",
    before_example: "proven_fix_before_example",
  },
  proven_transform: { transform_id: "proven_transform_id", provider: "proven_transform_provider" },
  orphan_native_skip: {
    file: "native_skip_file",
    tool: "native_skip_tool",
    rule: "native_skip_rule",
    reason: "native_skip_reason",
    expires: "native_skip_expires",
  },
  standards_report: { coverage_gap: "standards_text" },
  standards_convention: {
    id: "standards_convention_id",
    title: "standards_text",
    evidence: "standards_text",
  },
  standards_rule: { rule: "rule_id", title: "standards_text" },
  standards_location: { file: "file" },
  standards_conforming: { rule: "rule_id", title: "standards_text" },
  standards_inconclusive: { rule: "rule_id", title: "standards_text", reason: "standards_text" },
  // A clipped address or source names something else, so a producer omits an entry over these
  // caps and says `complete: false`; `sanitizeCodeFacts` does the same.
  code_module: {
    root: "file",
    file: "file",
    address: "code_address",
    source: "module_source",
    version: "module_version",
  },
  code_database: {
    root: "file",
    file: "file",
    address: "code_address",
    type: "code_resource_type",
    environment: "code_environment",
    value_file: "file",
  },
} as const satisfies Record<string, Record<string, keyof typeof WIRE_LIMITS>>);

type FieldLimits = typeof WIRE_FIELD_LIMITS;

/**
 * Clip a text field to the cap the Cloud holds it to, marker included (see
 * `capWire`). Prefer this to `capWire(text, <number>)`: the group and field name
 * the cap, so a literal copied from the Cloud schema cannot drift from it, and
 * the same field name under two groups (`remediation_hint` on a finding and on
 * a proven fix) gets the right one of its two caps.
 *
 *   clipField("proven_fix", "remediation_hint", hint)   // 600
 *   clipField("finding", "remediation_hint", hint)      // 2000
 */
export function clipField<G extends keyof FieldLimits, F extends keyof FieldLimits[G] & string>(
  group: G,
  field: F,
  text: string,
): string {
  const key = (WIRE_FIELD_LIMITS[group] as Record<string, keyof typeof WIRE_LIMITS>)[field];
  return capWire(text, WIRE_LIMITS[key as keyof typeof WIRE_LIMITS]);
}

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
