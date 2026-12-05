# @arkwarden/policy-spec

A declarative format for single-attribute policy rules over Terraform planned values, with validation, evaluation and a self-test that rejects a rule which can never fail.

## Install

```sh
npm install @arkwarden/policy-spec
```

Requires Node.js 24 or later. The package is ESM only and ships its own TypeScript declarations. It depends on `@arkwarden/crosswalk` (the theme list) and `@arkwarden/report-contract` (severities).

## Entry points

There is no root import. Import each module by its subpath, for example `@arkwarden/policy-spec/spec`.

| Subpath | Provides |
| --- | --- |
| `@arkwarden/policy-spec/spec` | The rule type, validation, evaluation against planned values, fixture generation and the self-test. |
| `@arkwarden/policy-spec/operators` | Only the list of operators, with no imports, for code that must stay small, such as a browser bundle. |

## Usage

Define a rule, validate it and test it:

```ts
import { evaluateSpec, selfTestSpec, validateSpec, type PolicyRuleSpec } from "@arkwarden/policy-spec/spec";

const rule: PolicyRuleSpec = {
  id: "bucket-encrypted",
  title: "Storage buckets use server-side encryption",
  source_requirement: "Data at rest must be encrypted.",
  resource_type: "aws_s3_bucket",
  attribute: "server_side_encryption_configuration.rule.apply_server_side_encryption_by_default.sse_algorithm",
  operator: "in",
  value: ["AES256", "aws:kms"],
  when_absent: "violation",
  severity: "high",
  theme: "encryption-at-rest",
  message: "Enable server-side encryption on the bucket.",
};

const errors = validateSpec(rule);
if (errors.length > 0) throw new Error(errors.join("\n"));

const report = selfTestSpec(rule);
console.log(report.passed, report.denies_something); // true true
```

Evaluate it against one resource's planned values:

```ts
import { authoredRuleId, evaluateSpec, type PolicyRuleSpec } from "@arkwarden/policy-spec/spec";

declare const rule: PolicyRuleSpec;

const verdict = evaluateSpec(rule, {
  server_side_encryption_configuration: {
    rule: { apply_server_side_encryption_by_default: { sse_algorithm: "AES256" } },
  },
});
console.log(authoredRuleId(rule.id), verdict.violates, verdict.reason);
```

## API reference

`spec`

- `PolicyRuleSpec` is the rule: `id`, `title`, `source_requirement`, `resource_type`, `attribute`, `operator`, `value`, `when_absent`, `severity`, `theme`, `message` and optional examples.
- `validateSpec(spec)` returns a list of error messages, empty when the rule is valid.
- `evaluateSpec(spec, values)` returns `{ violates, reason }` for one resource's planned values.
- `selfTestSpec(spec)` runs the rule against generated fixtures and returns a `SelfTestReport`.
- `buildFixtures(spec, values?)` builds those fixtures: compliant, violating, absent and, for `non_empty`, empty.
- `resolvePath(root, path, options?)` and `valueSatisfies(spec, value)` are the lower-level pieces of evaluation.
- `nestValue(path, leaf)` builds the nested object a dotted path implies.
- `rejectUnsafePattern(pattern)` returns the reason a `matches` pattern is refused, or `null`.
- `authoredRuleId(id)` returns the fully qualified identifier, such as `policy:bucket-encrypted`. `AUTHORED_RULE_PREFIX` is the prefix.
- `MAX_MATCH_SUBJECT` is the longest value a `matches` rule is run against (4096 characters). A longer value is not tested and counts as violating, because the emitted policy matches the whole string.

`operators`

- `POLICY_OPERATORS` is `equals`, `not_equals`, `in`, `not_in`, `present`, `absent`, `is_true`, `is_false`, `matches`, `gte`, `lte` and `non_empty`. `PolicyOperator` is its type.

## Notes

- A rule states the condition a resource must meet. `evaluateSpec` reports a violation when the planned value does not satisfy the operator.
- `when_absent` is required and never defaulted. It says what the rule concludes when the attribute is not set: `"violation"` for something like an encryption setting, `"compliant"` for something like an access setting whose default is safe.
- Paths are dotted. A segment that resolves to a list is flattened, and the rule must hold for every element.
- `selfTestSpec` passes only if every fixture behaves as expected and the rule can deny something. A rule that agrees with every fixture by never firing does not pass.
- `validateSpec` requires a `source_requirement`, so each rule carries the sentence it came from, and a `theme` from `@arkwarden/crosswalk/themes`.
- Comparison operators are type-guarded. A string is never ordered against a number.
- `matches` patterns are screened before use. Patterns that are too long, that use syntax RE2 reads differently from JavaScript, or that nest quantifiers inside repeated groups are refused. Evaluation has a time budget: 100 ms per value and 500 ms across all the values one rule resolves in a single `evaluateSpec` call. A value that exceeds it, and any value left once the allowance is spent, counts as a violation. Nothing is remembered between calls, so a slow value does not make the pattern fail for other values. `matches` rules must supply `example_compliant` and `example_violating`.
- The `spec` module uses `node:vm` to evaluate patterns, so import `operators` instead where only the list is needed in a browser.
- Rules apply to one resource's planned values at a time. There are no cross-resource conditions.

## Versioning

This package follows semantic versioning. While the version is below 1.0.0, a minor release may contain breaking changes, so use a tilde range or an exact version if you need stability.

## Licence

AGPL-3.0-or-later. See [LICENSE](./LICENSE).
