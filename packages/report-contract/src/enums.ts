/**
 * The closed vocabularies the report wire is made of.
 *
 * WHY THESE LIVE IN A PACKAGE. Three codebases speak this wire — the engine
 * POSTs a snapshot, the Cloud validates and stores it, and the MCP server reads
 * it back for an IDE. Until now each held its own copy: the engine as `const`
 * arrays in `cloudReport.ts`, the Cloud as zod enums in `schemas.ts`, the MCP
 * server as bare `string` (its `Finding.severity` and `Finding.assessability`
 * are untyped, so a value none of the three recognises reaches a user's editor
 * with no complaint from anything). A JSON fixture was byte-copied into two of
 * the three repos to pin them, and the engine's own note admitted the shape:
 * "kept in sync by hand across the action ⇄ cloud JSON boundary (the two
 * codebases can't share types)". This package is what makes that sentence false.
 *
 * EVERY ARRAY IS ORDERED AND EXPORTED AS AN ARRAY, not as a bare union type. The
 * order is part of the contract for `run_mode` (the Cloud's Postgres enum is
 * ordered) and a set comparison needs values at runtime, not just at compile
 * time — a type alone cannot be asserted against a fixture.
 *
 * ADDING A VALUE IS A CLOUD-FIRST CHANGE, always. The server rejects a value its
 * enum does not carry, and a report is a whole snapshot rather than a delta, so
 * a drifted value does not degrade one field — it 400s every customer's run at
 * once. Publish the Cloud's enum, then this package, then the engine that emits
 * it.
 */

/** Repo-level posture, worst-first. */
export const POSTURES = ["action-required", "advisory", "clean"] as const;
export type Posture = (typeof POSTURES)[number];

/** Lifecycle of one recorded run. */
export const RUN_STATUSES = ["queued", "running", "success", "failed"] as const;

/**
 * The verbs a run can report itself as, lower-cased.
 *
 * ORDER IS LOAD-BEARING here in a way it is not for the others: this mirrors a
 * Postgres enum, and the engine's contract test compares the sequence rather
 * than the set. The engine's own mode NAMES are title-cased ("Remediate") and
 * one does not lower 1:1 — "RemediateAndRefactor" reports as
 * "remediate-refactor" — so the engine keeps an alias table; the alias table is
 * engine-side because the alias is a fact about the engine's naming, not about
 * the wire.
 */
export const RUN_MODES = [
  "remediate",
  "assess",
  "review",
  "refactor",
  "remediate-refactor",
  "policygate",
  "updatedependencies",
  "modernizedeprecated",
  "costoptimization",
  "driftdetect",
  "complianceaudit",
  "summarizepr",
  "incrementalreview",
  "addressreviews",
  "resolveconflicts",
  "terraformcodereview",
] as const;

/**
 * The gate verdict a review or branch run reports, evaluated over the findings
 * it judged. `inconclusive` is a gate that ran but could not reach a verdict (a
 * scanner did not run): a consumer must never read it as a pass. A gate that was
 * never evaluated is `null` on the wire, not a value here, so "no gate" can
 * never be read as a pass either.
 */
export const REVIEW_GATE_VERDICTS = ["pass", "fail", "inconclusive"] as const;
export type ReviewGateVerdict = (typeof REVIEW_GATE_VERDICTS)[number];

/** Finding severity, worst-first — the order the array itself declares. */
export const SEVERITIES = ["critical", "high", "medium", "low", "info"] as const;
export type Severity = (typeof SEVERITIES)[number];

/** What KIND of defect a finding is, independent of how bad it is. */
export const CATEGORIES = ["security", "style", "correctness", "cost"] as const;

/**
 * How far a check actually got — the five-status honesty taxonomy.
 *
 * The point of carrying five values rather than a boolean is that "no finding"
 * must never read as "compliant" and the engine must never claim to have proven
 * something it cannot see from code. `inconclusive` is a coverage gap, not a
 * pass; `not-code-verifiable` is a control that needs human evidence, which IaC
 * scanning structurally cannot settle either way.
 *
 * The Cloud schema DEFAULTS this to `fail`, which is safe only because the
 * engine always sends it. It did not always: the field was computed and dropped,
 * so every finding arrived claiming a code-verified violation — including the
 * ones the engine had just declined to assert. A default is a fallback, never
 * the mechanism.
 */
export const ASSESSABILITIES = [
  "pass",
  "fail",
  "not-applicable",
  "inconclusive",
  "not-code-verifiable",
] as const;
export type Assessability = (typeof ASSESSABILITIES)[number];

/**
 * What a live-cloud finding says about Import, the IaC of its resource. Optional per finding:
 * a finding with no answer (no inventory was joined) sends none, which is NOT any of these.
 *
 * - `imported`: Import wrote the resource's configuration, so the fix goes to its Terraform.
 * - `import_available`: the inventory knows the live resource but no Terraform manages it, and
 *   Import can take it on (the selection left it out, or it was listed and not taken on): import
 *   it first.
 * - `not_applicable`: no import answers it (Import could not import it, or the check is one no
 *   Terraform fixes).
 *
 * The Cloud carries it before this package does, so a consumer need not wait for a release.
 */
export const IMPORT_OUTCOMES = ["imported", "import_available", "not_applicable"] as const;
export type ImportOutcome = (typeof IMPORT_OUTCOMES)[number];

/**
 * Where the AI model a run used came from, for analytics on who pays for it.
 *
 * - `managed`: the platform's own model access.
 * - `own_key`: the customer's own provider key.
 * - `free_fallback`: the free model a run falls back to when neither is available.
 *
 * Optional per run: a run that resolved no model sends none, which is NOT any of these.
 */
export const MODEL_SOURCES = ["managed", "own_key", "free_fallback"] as const;
export type ModelSource = (typeof MODEL_SOURCES)[number];

/** Whether the CI runner that produced a run was hosted by the CI provider or by the customer. */
export const RUNNER_KINDS = ["github-hosted", "self-hosted"] as const;
export type RunnerKind = (typeof RUNNER_KINDS)[number];

/** Where a suppression came from — the repo's own source, a repo policy file, or
 *  an org-level policy applied at ingest. */
export const SUPPRESSION_SOURCES = ["inline", "policy", "org"] as const;

/**
 * The verdict a behaviour-preserving refactor ships with.
 *
 * `proposed-unproven` is a first-class value, not a failure: adopting a
 * third-party module is a change no equivalence check can prove, and saying so
 * is more useful than withholding the refactor or overstating it.
 */
export const EQUIVALENCE_VERDICTS = [
  "equivalence-proven",
  "equivalence-failed",
  "equivalence-unverifiable",
  "proposed-unproven",
] as const;
export type EquivalenceVerdict = (typeof EQUIVALENCE_VERDICTS)[number];

/**
 * How consistently a repository follows one convention, in the standards report.
 *
 * `not-applicable` is the load-bearing value: nothing was there to observe. It is
 * NOT a pass. A repository with no module calls has no module-pinning convention,
 * and reporting "followed" over zero instances is a claim with no evidence. A
 * consumer must never render it as `followed`, and never as a percentage.
 */
export const CONVENTION_VERDICTS = ["followed", "mixed", "not-followed", "not-applicable"] as const;
export type ConventionVerdict = (typeof CONVENTION_VERDICTS)[number];

/**
 * How much a standards-report rule row claims. `verified` means code decides it,
 * `review-required` means a human has to decide, and `advisory` means it is
 * informational only.
 */
export const STANDARDS_BANDS = ["verified", "review-required", "advisory"] as const;

/** The clouds a database in `report.code_facts` can be in. */
export const CLOUDS = ["aws", "azure", "gcp"] as const;
export type Cloud = (typeof CLOUDS)[number];

/** Where a module call in `report.code_facts` takes its module from. */
export const MODULE_KINDS = ["registry", "git", "local", "other"] as const;
export type ModuleKind = (typeof MODULE_KINDS)[number];

/**
 * How a database's days of backups are known: written in the code, left to the provider's default,
 * or `unknown`. Anything that is not certain is `unknown`, never one of the other two.
 */
export const DATABASE_STATUSES = ["set", "default", "unknown"] as const;
export type DatabaseStatus = (typeof DATABASE_STATUSES)[number];

/** Google Cloud counts backups where the others count days. */
export const BACKUP_UNITS = ["days", "backups"] as const;
export type BackupUnit = (typeof BACKUP_UNITS)[number];

/** Why a database's value is `unknown`. */
export const DATABASE_UNKNOWN_REASONS = [
  "from_outside_code",
  "computed",
  "unknown_module",
] as const;
export type DatabaseUnknownReason = (typeof DATABASE_UNKNOWN_REASONS)[number];
