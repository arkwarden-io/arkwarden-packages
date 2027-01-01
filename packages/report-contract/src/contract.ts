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
  BACKUP_UNITS,
  type BackupUnit,
  CATEGORIES,
  CLOUDS,
  type Cloud,
  CONVENTION_VERDICTS,
  DATABASE_STATUSES,
  DATABASE_UNKNOWN_REASONS,
  type DatabaseStatus,
  type DatabaseUnknownReason,
  EQUIVALENCE_VERDICTS,
  IMPORT_OUTCOMES,
  MODEL_SOURCES,
  MODULE_KINDS,
  type ModuleKind,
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

/**
 * One module call in `report.code_facts`. `root` is the folder Terraform runs in, `""` for the
 * repository itself. `address` has no instance keys. The producer removes passwords and tokens
 * from `source`.
 */
export type CodeModule = {
  root: string;
  file: string;
  line: number;
  address: string;
  source: string;
  version: string | null;
  kind: ModuleKind;
};

/** One database in `report.code_facts`, and what the code says about its days of backups. */
export type CodeDatabase = {
  root: string;
  file: string;
  line: number;
  address: string;
  type: string;
  cloud: Cloud;
  environment: string | null;
  status: DatabaseStatus;
  value: number | null;
  unit: BackupUnit;
  value_file: string | null;
  value_line: number | null;
  reason: DatabaseUnknownReason | null;
};

/**
 * The optional `report.code_facts` field: what a run read in the code of the default branch. A
 * missing field means "not read" and changes nothing on the receiver. An empty list means "there
 * are none". `complete` is false when a list may lack entries.
 */
export type CodeFacts = {
  complete: boolean;
  modules: CodeModule[];
  databases: CodeDatabase[];
};

type Check = (value: unknown) => boolean;

const text =
  (max: number, min = 1): Check =>
  (value) =>
    typeof value === "string" && value.length >= min && value.length <= max;
const count =
  (min: number): Check =>
  (value) =>
    Number.isInteger(value) &&
    (value as number) >= min &&
    (value as number) <= WIRE_LIMITS.code_number_max;
const oneOf =
  (values: readonly string[]): Check =>
  (value) =>
    values.includes(value as string);
const orNull =
  (check: Check): Check =>
  (value) =>
    value === null || check(value);

const CODE_MODULE_CHECKS: Record<keyof CodeModule, Check> = {
  root: text(WIRE_LIMITS.file, 0),
  file: text(WIRE_LIMITS.file),
  line: count(1),
  address: text(WIRE_LIMITS.code_address),
  source: text(WIRE_LIMITS.module_source),
  version: orNull(text(WIRE_LIMITS.module_version)),
  kind: oneOf(MODULE_KINDS),
};

const CODE_DATABASE_CHECKS: Record<keyof CodeDatabase, Check> = {
  root: text(WIRE_LIMITS.file, 0),
  file: text(WIRE_LIMITS.file),
  line: count(1),
  address: text(WIRE_LIMITS.code_address),
  type: text(WIRE_LIMITS.code_resource_type),
  cloud: oneOf(CLOUDS),
  environment: orNull(text(WIRE_LIMITS.code_environment)),
  status: oneOf(DATABASE_STATUSES),
  value: orNull(count(0)),
  unit: oneOf(BACKUP_UNITS),
  value_file: orNull(text(WIRE_LIMITS.file)),
  value_line: orNull(count(1)),
  reason: orNull(oneOf(DATABASE_UNKNOWN_REASONS)),
};

/**
 * One list of `code_facts`: the first `max` entries that pass every check, with only the checked
 * keys, and whether any entry was left out. `undefined` when the value is not a list, or when it
 * had entries and none passed, because an empty list would say that there are none.
 */
function readCodeList<T>(
  value: unknown,
  checks: Record<keyof T & string, Check>,
  max: number,
): { kept: T[]; cut: boolean } | undefined {
  if (!Array.isArray(value)) return undefined;
  const kept: T[] = [];
  for (const entry of value) {
    if (kept.length >= max) break;
    if (typeof entry !== "object" || entry === null) continue;
    const record = entry as Record<string, unknown>;
    const fields = Object.entries<Check>(checks);
    if (!fields.every(([key, check]) => check(record[key]))) continue;
    kept.push(Object.fromEntries(fields.map(([key]) => [key, record[key]])) as T);
  }
  if (kept.length === 0 && value.length > 0) return undefined;
  return { kept, cut: kept.length < value.length };
}

/**
 * Read `report.code_facts` from an untrusted value. It never rejects the report: an entry that is
 * not what the contract says, a text over its cap included, is left out, and so is every entry
 * after the first `WIRE_LIMITS.code_modules` or `code_databases`. Either makes `complete` false.
 * The result is `undefined` ("not read") when the value or one of its lists has the wrong shape,
 * or when a list had entries and none could be read. Pure.
 */
export function sanitizeCodeFacts(value: unknown): CodeFacts | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const { complete, modules, databases } = value as Record<string, unknown>;
  const calls = readCodeList<CodeModule>(modules, CODE_MODULE_CHECKS, WIRE_LIMITS.code_modules);
  const found = readCodeList<CodeDatabase>(
    databases,
    CODE_DATABASE_CHECKS,
    WIRE_LIMITS.code_databases,
  );
  if (!calls || !found) return undefined;
  return {
    complete: complete === true && !calls.cut && !found.cut,
    modules: calls.kept,
    databases: found.kept,
  };
}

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
    "code_facts",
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
  // What the code of the default branch holds. Optional: see `CodeFacts`.
  code_facts: ["complete", "modules", "databases"] as const satisfies readonly (keyof CodeFacts)[],
  code_module: [
    "root",
    "file",
    "line",
    "address",
    "source",
    "version",
    "kind",
  ] as const satisfies readonly (keyof CodeModule)[],
  code_database: [
    "root",
    "file",
    "line",
    "address",
    "type",
    "cloud",
    "environment",
    "status",
    "value",
    "unit",
    "value_file",
    "value_line",
    "reason",
  ] as const satisfies readonly (keyof CodeDatabase)[],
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
      module_kind: [...MODULE_KINDS],
      cloud: [...CLOUDS],
      database_status: [...DATABASE_STATUSES],
      backup_unit: [...BACKUP_UNITS],
      database_unknown_reason: [...DATABASE_UNKNOWN_REASONS],
    },
    $control_ids_comment: CONTROL_IDS_COMMENT,
    control_ids: [...CONTROL_IDS],
    fields: Object.fromEntries(Object.entries(WIRE_FIELDS).map(([k, v]) => [k, [...v]])),
    limits: { $comment: LIMITS_COMMENT, ...WIRE_LIMITS },
  };
}
