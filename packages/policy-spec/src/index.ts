/**
 * `@infraweaver-io/policy-spec` — the authored-policy rule spec, declared once.
 *
 * Prefer the SUBPATH import (`@infraweaver-io/policy-spec/spec`), matching the
 * house style in the sibling packages.
 */
export {
  AUTHORED_RULE_PREFIX,
  authoredRuleId,
  buildFixtures,
  evaluateSpec,
  MAX_MATCH_SUBJECT,
  nestValue,
  POLICY_OPERATORS,
  type PolicyFixture,
  type PolicyOperator,
  type PolicyRuleSpec,
  type PolicyScalar,
  rejectUnsafePattern,
  resolvePath,
  type SelfTestCase,
  type SelfTestReport,
  type SpecVerdict,
  selfTestSpec,
  validateSpec,
  valueSatisfies,
  type WhenAbsent,
} from "./spec.ts";
