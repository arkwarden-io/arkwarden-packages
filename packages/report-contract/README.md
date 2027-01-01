# @arkwarden/report-contract

The shared data contract for ArkWarden compliance reports: the allowed values for each enumerated field, size limits for text fields, the set of compliance control identifiers, and the functions that derive a repository's posture and a control's verdict from findings.

ArkWarden Refactor, which produces reports, and any service that receives them can depend on this one package so that they cannot disagree about the format.

## Install

```sh
npm install @arkwarden/report-contract
```

Requires Node.js 24 or later. The package is ESM only, ships its own TypeScript declarations and has no runtime dependencies.

## Entry points

There is no root import. Import each module by its subpath, for example `@arkwarden/report-contract/enums`.

| Subpath | Provides |
| --- | --- |
| `@arkwarden/report-contract/enums` | The closed value sets for severities, run modes and statuses, assessability, postures and other enumerated fields. |
| `@arkwarden/report-contract/limits` | Size limits for report fields, and helpers that clip text to them. |
| `@arkwarden/report-contract/posture` | Derivation of a repository's posture from findings and of a control's verdict from evidence. |
| `@arkwarden/report-contract/controls` | The list of compliance control identifiers a finding may cite. |
| `@arkwarden/report-contract/contract` | The whole contract as one JSON-serialisable document, and the review block type. |

## Usage

Derive a posture and roll up a control's evidence:

```ts
import { ASSESSABILITIES, type Assessability } from "@arkwarden/report-contract/enums";
import { derivePosture, rollupVerdict } from "@arkwarden/report-contract/posture";

const posture = derivePosture([
  { severity: "high", assessability: "fail" },
  { severity: "low", assessability: "fail", suppressed: true },
]);
console.log(posture); // "action-required"

const verdict: Assessability = rollupVerdict(["pass", "inconclusive"]);
console.log(verdict, ASSESSABILITIES.includes(verdict)); // inconclusive true
```

Clip a text field to the cap the receiver enforces:

```ts
import { capWire, clipField, WIRE_LIMITS } from "@arkwarden/report-contract/limits";

const hint = clipField("finding", "remediation_hint", "x".repeat(5000));
console.log(hint.length === WIRE_LIMITS.remediation_hint); // true; the tail is replaced by "…"
console.log(capWire("abcdef", 4)); // abc…
```

## API reference

`enums`

- `SEVERITIES`, `POSTURES`, `ASSESSABILITIES`, `CATEGORIES`, `RUN_MODES`, `RUN_STATUSES`, `REVIEW_GATE_VERDICTS`, `IMPORT_OUTCOMES`, `MODEL_SOURCES`, `RUNNER_KINDS`, `SUPPRESSION_SOURCES`, `EQUIVALENCE_VERDICTS`, `CONVENTION_VERDICTS`, `STANDARDS_BANDS`, `CLOUDS`, `MODULE_KINDS`, `DATABASE_STATUSES`, `BACKUP_UNITS` and `DATABASE_UNKNOWN_REASONS` are read-only arrays of the allowed values.
- The matching types `Severity`, `Posture`, `Assessability` and so on are derived from them.

`limits`

- `WIRE_LIMITS` holds the numeric caps and `WIRE_FIELD_LIMITS` records which cap applies to which text field in which group.
- `clipField(group, field, text)` clips a field to its cap.
- `capWire(text, max)` clips any text to `max` characters.
- `TRUNCATION_MARKER` is the ellipsis character a clipped field ends with.

`posture`

- `derivePosture(findings)` returns `"action-required"`, `"advisory"` or `"clean"`.
- `rollupVerdict(statuses)` returns the worst status among a control's evidence.
- `coerceAssessability(value)` maps text to a known assessability, with unknown values becoming `"inconclusive"`.

`controls`

- `CONTROL_IDS` is the sorted list of valid control identifiers.

`contract`

- `reportWireContract()` returns the contract as a plain object with `version`, `enums`, `fields`, `control_ids` and `limits`.
- `ReviewBlock`, `ReviewFinding`, `RunEngine` and `RunProvider` describe the optional pull-request review section of a report.
- A report's `run` may also carry these optional fields, all of which describe the run for analytics:
  - `action_version`, `harness` and `model_provider` are text of at most 40 characters.
  - `runner_os` is text of at most 20 characters.
  - `model_source` is one of `managed`, `own_key` or `free_fallback`.
  - `runner_kind` is one of `github-hosted` or `self-hosted`.
  - `providers` is an optional list of `{ source, version }` entries naming the Terraform or OpenTofu providers the run used, at most 50. `source` is a lowercase registry address (`registry.terraform.io/hashicorp/aws`) of at most 200 characters and `version` is at most 64. `sanitizeRunProviders(value)` reads the list from an untrusted value: it drops an invalid entry instead of rejecting the report, keeps the first 50 valid ones, and returns `undefined` when none remains.
  - A producer clips the text fields with `clipField("run", field, text)`, and sends no field it has no value for.
- `CodeFacts`, `CodeModule` and `CodeDatabase` describe the optional `code_facts` field of a report: the module calls and databases in the code of the default branch.
  - A missing field means "not read" and changes nothing. An empty list means "there are none". `complete` is false when a list may lack entries.
  - `sanitizeCodeFacts(value)` reads the field from an untrusted value and never rejects the report. It leaves out an entry that is malformed or over a cap and every entry after the first 500 of a list, and then sets `complete` to false. It returns `undefined` when the field or a list has the wrong shape, or when a list had entries and none could be read.
  - It does not remove passwords or tokens from a module's `source`. The producer and the receiver do that.

## Notes

- Field names are part of the contract. A renamed field does not fail loudly: the value just stops arriving. Iterate `reportWireContract().fields` in a contract test so a rename is caught.
- `derivePosture` counts a finding as open only when its assessability is `fail` and it is not suppressed. Findings that are `inconclusive` or `not-code-verifiable` do not make a repository `action-required`, but they still rank above `pass` in `rollupVerdict`, so they can never be read as passing.
- `coerceAssessability` and `rollupVerdict` never turn something unrecognised into `pass`. An unknown value becomes `inconclusive`.
- `capWire` and `clipField` never return text longer than the cap, and they end with `…` when they cut, so clipped text is distinguishable from text that fitted. Caps count characters, and a cut never splits a surrogate pair.
- A receiver that validates against its own copy of the enums rejects values it does not know, so upgrade receivers before producers when moving to a version that adds values.
- The enums and limits are data, so a minor release may add values. Code that must handle every value should iterate the arrays rather than hard-code them.

## Versioning

This package follows semantic versioning. While the version is below 1.0.0, a minor release may contain breaking changes, so use a tilde range or an exact version if you need stability.

## Licence

AGPL-3.0-only. See [LICENSE](./LICENSE).
