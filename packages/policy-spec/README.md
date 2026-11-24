# `@infraweaver-io/policy-spec`

The authored-policy rule spec: **validate** it, **evaluate** it against planned
values, and **self-test** it.

```ts
import { validateSpec, selfTestSpec, evaluateSpec } from "@infraweaver-io/policy-spec/spec";
```

| Export | What it does |
|---|---|
| `validateSpec` | Structural errors — id shape, operand arity, theme, severity, regex safety |
| `selfTestSpec` | Runs a rule against fixtures it generates from itself; reports `passed` and `denies_something` |
| `evaluateSpec` / `valueSatisfies` / `resolvePath` | The verdict, universal over list-valued paths |
| `buildFixtures` / `nestValue` | The compliant/violating pair a self-test needs |
| `rejectUnsafePattern` / `MAX_MATCH_SUBJECT` | The ReDoS and non-RE2-syntax refusal for `matches` (lookaround, backreferences, `\p`, other JS-only escapes) |
| `authoredRuleId` / `AUTHORED_RULE_PREFIX` | The fully-qualified rule id |

`POLICY_OPERATORS` and `PolicyOperator` are also exported from
`@infraweaver-io/policy-spec/operators`, a module with no imports. `/spec` evaluates
`matches` patterns in a `node:vm` context, so browser code that only needs the operator
list (a rule editor's dropdown) imports it from `/operators` and keeps `node:vm` out of its
bundle. `/spec` re-exports the same values and creates its context on the first match.

## Why this exists

Rego's worst failure mode is silent. A rule referencing a field the plan JSON does
not have is not an error — it is **vacuously satisfied**, so it never denies. A
policy that reads as enforced and passes everything is worse than no policy,
because a control owner ticks the box and nothing in the diff shows it.

The Action refuses such a spec at emit time. The Cloud has to refuse the *same*
spec when a human saves it, or an org carries a rule the Action will never emit.
So both sides need identical validate/evaluate/self-test semantics.

Until this package they each had their own copy, pinned by a hand-authored
`contracts/policy-rule-selftest.json`. It was the only cross-repo pair mirroring
**logic** rather than a file format — which is the case a fixture handles worst:
two implementations can pass every pinned case and still disagree on an input
neither fixture covers. `spec.test.ts` still asserts against that contract, since
it is the specification and not an emitted artifact; it just no longer has two
implementations to hold together.

## What stays with each consumer

- **The Action** keeps Rego emission (`emitRego`, `REGO_PRELUDE`) on top of these
  primitives. Generation is the Action's job; this module emits no Rego.
- **The Cloud** keeps its authoring gate — the composition of `validateSpec` +
  `selfTestSpec` into one save-time decision — because its messages are
  author-facing UI copy, not shared semantics.

## Vocabularies are not redeclared

`severity` comes from `@infraweaver-io/report-contract` and `theme` from
`@infraweaver-io/crosswalk`, because those are the same vocabularies the rest of
the product speaks. The Cloud's copy previously hard-coded both; the theme list
in particular was a *third* hand-synced pair whose own comment admitted it
"mirrors the ENGINE's `THEME_TO_NIST` keys".

## Breaking changes in the next release

These changes were committed as `fix` or `feat` and break callers; they ship together in the next release of `@infraweaver-io/policy-spec`.

- `buildFixtures` adds an `"empty"` fixture kind for `non_empty`, and `SelfTestReport.cases` has one more row. An exhaustive switch on the fixture kind, or a test that counts cases, needs updating.
- `non_empty` with `when_absent: compliant` now violates on `[]` (and on a nested empty list); saved rules that relied on the old result change verdict.
- `matches` patterns that use syntax RE2 reads differently from JavaScript (lookaround, backreferences, `\p{..}`, `\A`, POSIX classes) are refused by `validateSpec`.
