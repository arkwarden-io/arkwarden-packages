/**
 * The closed predicate set an authored policy rule can use, on its own so a browser bundle can
 * import it. `./spec` re-exports it, but that module evaluates `matches` patterns in a `node:vm`
 * context, which a client component must not pull in just to list the operators.
 *
 * Keep this module free of imports.
 */

/** The closed predicate set. Anything not expressible here is not authorable —
 *  an operator we cannot evaluate in process is one whose rule we cannot
 *  self-test. */
export const POLICY_OPERATORS = [
  "equals",
  "not_equals",
  "in",
  "not_in",
  "present",
  "absent",
  "is_true",
  "is_false",
  "matches",
  "gte",
  "lte",
  "non_empty",
] as const;

export type PolicyOperator = (typeof POLICY_OPERATORS)[number];
