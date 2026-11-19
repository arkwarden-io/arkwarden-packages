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

## Why this exists

Rego's worst failure mode is silent. A rule referencing a field the plan JSON does
not have is not an error — it is **vacuously satisfied**, so it never denies. A
policy that reads as enforced and passes everything is worse than no policy,
because a control owner ticks the box and nothing in the diff shows it.

The engine refuses such a spec at emit time. The Cloud has to refuse the *same*
spec when a human saves it, or an org carries a rule the engine will never emit.
So both sides need identical validate/evaluate/self-test semantics.

Until this package they each had their own copy, pinned by a hand-authored
`contracts/policy-rule-selftest.json`. It was the only cross-repo pair mirroring
**logic** rather than a file format — which is the case a fixture handles worst:
two implementations can pass every pinned case and still disagree on an input
neither fixture covers. `spec.test.ts` still asserts against that contract, since
it is the specification and not an emitted artifact; it just no longer has two
implementations to hold together.

## What stays with each consumer

- **The engine** keeps Rego emission (`emitRego`, `REGO_PRELUDE`) on top of these
  primitives. Generation is the engine's job; this module emits no Rego.
- **The Cloud** keeps its authoring gate — the composition of `validateSpec` +
  `selfTestSpec` into one save-time decision — because its messages are
  author-facing UI copy, not shared semantics.

## Vocabularies are not redeclared

`severity` comes from `@infraweaver-io/report-contract` and `theme` from
`@infraweaver-io/crosswalk`, because those are the same vocabularies the rest of
the product speaks. The Cloud's copy previously hard-coded both; the theme list
in particular was a *third* hand-synced pair whose own comment admitted it
"mirrors the ENGINE's `THEME_TO_NIST` keys".
