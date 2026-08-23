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
export type RunStatus = (typeof RUN_STATUSES)[number];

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
] as const;
export type RunMode = (typeof RUN_MODES)[number];

/** Finding severity, worst-first — the order `SEVERITY_RANK` indexes. */
export const SEVERITIES = ["critical", "high", "medium", "low", "info"] as const;
export type Severity = (typeof SEVERITIES)[number];

/** What KIND of defect a finding is, independent of how bad it is. */
export const CATEGORIES = ["security", "style", "correctness", "cost"] as const;
export type Category = (typeof CATEGORIES)[number];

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

/** Where a suppression came from — the repo's own source, a repo policy file, or
 *  an org-level policy applied at ingest. */
export const SUPPRESSION_SOURCES = ["inline", "policy", "org"] as const;
export type SuppressionSource = (typeof SUPPRESSION_SOURCES)[number];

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

/** Worst-first index of a severity — lower is worse. */
export const SEVERITY_RANK: Readonly<Record<Severity, number>> = Object.freeze(
  Object.fromEntries(SEVERITIES.map((s, i) => [s, i])) as Record<Severity, number>,
);
