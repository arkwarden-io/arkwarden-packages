# `@infraweaver-io/models`

The model catalog and the client-side accounting that goes with it.

| Module | What it is |
|---|---|
| `catalog` | Provider registry, alias table, slug → concrete-model-id resolution, per-provider env-var and managed-credential names, Bedrock/Vertex routing predicates |
| `costQuota` | Per-run USD spend ceiling |
| `tokenQuota` | Per-run token ceiling |
| `usage` | The `AgentUsage` record and its cost formatter |

Import by subpath. There is no barrel: every consumer names a module.

```ts
import { resolveModelSlug, providers } from "@infraweaver-io/models/catalog";
import { formatCostUsd } from "@infraweaver-io/models/usage";
```

## Scope

This package is the **catalog and the ceilings**, not the resolution pipeline. Choosing between BYOK
and a managed proxy, validating provider keys, and installing agent auth all stay with the host:
that code is bound to the host's own agent-harness types, and the extraction plan deliberately keeps
the harness per-product ("share the guardrails, not the harness").

Both quota modules are **input-only by design** — a spend or token ceiling must never be settable
from a file inside the repository under analysis, or a pull request could raise its own limit.
Callers are responsible for sourcing them from workflow inputs, never from repo config.

`catalog` is the source of truth for the host's generated model documentation, so a change here is a
documentation change too. The host regenerates and drift-tests its own page.

## Seams

This package has no dependencies and installs no global hooks — no logger, no `process.env` read.
What a consumer supplies is data, at the call site:

| Seam | Consumer supplies |
|---|---|
| `inspectRunTokenQuota(raw)` / `inspectRunCostQuota(raw)` | The raw input string, sourced from a **workflow input**, never repo config. Returns `absent`, `invalid` (with the raw text) or `ok`, so the host can fail the run, or say so, on a limit that was written but unreadable. A malformed limit becomes the default, never "no limit" |
| `resolveRunTokenQuota(parsed)` / `resolveRunCostQuota(parsed)` | The `ok` value, or `undefined` for `absent`; `undefined` applies the built-in default (10,000,000 tokens / $200), `0` means unlimited |
| `parseRunTokenQuota(raw)` / `parseRunCostQuota(raw)` | Deprecated. Return `undefined` for both an unset and an unreadable input, so a caller cannot warn on the second. Use the `inspect…` functions |
| `createTokenQuota(limit)` / `createCostQuota(limit)` → `observe(source, total)` | A **stable** source key per accumulator (an attempt id, not a message id) and that source's running **total**, not a delta. The quota only latches `exhausted()`; stopping the run — and throwing `TokenQuotaExceededError` / `CostQuotaExceededError` with `gap()` so retry paths do not retry it — is the host's job |
| `getModelEnvVars(slug)` / `getModelManagedCredentials(slug)`, `*_MODEL_ID_ENV` | Nothing — they return env-var **names**. Reading the values, and choosing between BYOK and a managed proxy, stays with the host |
| `AgentUsage` | The host fills the record from its own harness output; aggregation lives with the harness |

The one host-specific string left: `gap()` names the inputs `max_run_tokens` / `max_run_cost_usd`
(`RUN_TOKEN_QUOTA_INPUT`, `RUN_COST_QUOTA_INPUT`). A consumer exposing the limits under other names
should not show that sentence verbatim.

## Breaking changes in the next release

These changes were committed as `fix` or `feat` and break callers; they ship together in the next release of `@infraweaver-io/models`.

- `RunCostQuota` and `RunTokenQuota` have a required `unusable()` method. Anything that implements or mocks these interfaces needs it to type-check.
- `ModelAlias` has two more properties, `fallbackKind` and `fallbackReviewBy`, required but `| undefined`. Object literals typed as `ModelAlias` need both.
- `resolveModelSlug` follows fallbacks. It used to return the alias's own id, and for `opencode/claude-opus` it now returns the Sonnet id, also for a temporary redirect. `resolveModelWithWarnings` is the form that reports it.
