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
