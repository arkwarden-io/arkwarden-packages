# `@infraweaver-io/report-contract`

The engine ⇄ Cloud ⇄ MCP report wire, declared once.

| Module | What it is |
|---|---|
| `enums` | `POSTURES`, `RUN_MODES`, `RUN_STATUSES`, `SEVERITIES`, `CATEGORIES`, `ASSESSABILITIES`, `SUPPRESSION_SOURCES`, `EQUIVALENCE_VERDICTS`, `SEVERITY_RANK` |
| `posture` | `derivePosture` and the control-verdict rollup (`rollupVerdict`, `coerceAssessability`, `VERDICT_PRIORITY`) |
| `controls` | `CONTROL_IDS` — the `compliance[]` join-key vocabulary |
| `limits` | `WIRE_LIMITS`, and `capWire` — which truncates to a cap AND leaves a `…`, so a clipped field cannot read as a whole one |
| `contract` | `WIRE_FIELDS`, `reportWireContract()`, `contractJson()` |

Import by subpath:

```ts
import { derivePosture, rollupVerdict } from "@infraweaver-io/report-contract/posture";
import { SEVERITIES, type Assessability } from "@infraweaver-io/report-contract/enums";
```

## Why this exists

Three codebases speak this wire, and each held its own copy of the vocabulary:
the engine as `const` arrays in `cloudReport.ts`, the Cloud as zod enums in
`schemas.ts`, and the MCP server as bare `string` — its `Finding.severity` and
`Finding.assessability` are untyped, so a value none of the three recognises
reaches a user's editor without anything objecting.

A JSON fixture was byte-copied into two of the three repos to pin the vocabulary,
and it worked: it is why `run_mode` and `severity` never drifted. What it could
not catch is a **semantic** disagreement — two functions computing different
answers from the same well-formed message. Both of these had already happened:

- **`derivePosture`** was implemented twice with different predicates. They
  agreed only by accident, because the engine was not sending `assessability` at
  all and the Cloud's schema default made the difference invisible. Sending the
  real value would have produced one snapshot with two postures.
- **The `compliance[]` control ids** are the actual join key, and nothing checked
  them. The framework *registry* was pinned across both repos — ids, names,
  revision — but that sits one level above the value being joined on. An id the
  Cloud could not resolve made the finding evidence no control, and a control
  with no failing evidence renders as a control that passed.

A fixture pins syntax. Sharing the function is what settles meaning.

## Scope

**In:** the closed vocabularies, the caps, the field-name manifest, the join-key
list, and the two derivations both ends run over the same findings.

**Out:** anything that knows *how* a finding is produced. The engine owns the
mapping from a defect to a crosswalk theme; the Cloud owns the control text and
framework structure. This package owns only the agreed intersection — which is
what a contract is.

## The fixture is generated, not replaced

Both repos keep `contracts/report-wire.json` and their byte-compare tests. That
mechanism is good — it fails in an isolated CI run rather than only when both
trees are checked out — and the Cloud repo needs it, because it consumes no
`@infraweaver-io/*` package today (adopting one is a registry-auth change, not a
code change).

So this package became the fixture's **source** rather than its replacement.
Regenerate both copies with `contractJson()`:

```ts
import { contractJson } from "@infraweaver-io/report-contract/contract";
writeFileSync("contracts/report-wire.json", contractJson());
```

Two-space indent and a trailing newline, matching what is checked in — the
byte-compare tests are literal, so the formatting is as much a part of the
contract as the values.

## Changing it

**Cloud first, always.** The server rejects a value its enum does not carry, and
a report is a whole snapshot rather than a delta — so a drifted value does not
degrade one field, it 400s every customer's run at once.

1. Ship the Cloud's enum / pack rows.
2. Publish this package.
3. Ship the engine that emits the new value.

Adding a value to an existing enum is not a `version` bump; restructuring the
document is.
