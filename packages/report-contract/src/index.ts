/**
 * `@infraweaver-io/report-contract` — the engine ⇄ Cloud ⇄ MCP report wire.
 *
 * Three codebases speak this wire and each held its own copy of the vocabulary:
 * the engine as const arrays, the Cloud as zod enums, the MCP server as bare
 * `string`. This package is the single declaration all three read.
 *
 * Prefer the SUBPATH imports (`@infraweaver-io/report-contract/enums`) over this
 * barrel, matching the house style in the sibling packages — a barrel is one
 * specifier for the whole surface, and `vi.mock` names a whole module.
 */

export {
  ASSESSABILITIES,
  type Assessability,
  CATEGORIES,
  type Category,
  EQUIVALENCE_VERDICTS,
  type EquivalenceVerdict,
  POSTURES,
  type Posture,
  RUN_MODES,
  RUN_STATUSES,
  type RunMode,
  type RunStatus,
  SEVERITIES,
  SEVERITY_RANK,
  type Severity,
  SUPPRESSION_SOURCES,
  type SuppressionSource,
} from "./enums.ts";

export { CONTROL_ID_SET, CONTROL_IDS } from "./controls.ts";

export { capWire, WIRE_LIMITS, type WireLimit } from "./limits.ts";

export {
  coerceAssessability,
  derivePosture,
  rollupVerdict,
  type ScorableFinding,
  VERDICT_PRIORITY,
} from "./posture.ts";

export {
  CONTRACT_VERSION,
  contractJson,
  reportWireContract,
  WIRE_FIELDS,
} from "./contract.ts";
