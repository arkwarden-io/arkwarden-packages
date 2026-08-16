<!-- markdownlint-disable MD013 MD060 -->

# `@infraweaver-io/models` — reserved

**Nothing is extracted here yet.** The package exists so the scope, publish workflow and
dependency direction are settled before the first module moves; it is `private: true` until then,
so an empty artefact cannot reach the registry.

## What lands here (extraction plan step 8)

| Source in `infraweaver-action` | Lines | Role |
|---|---|---|
| `utils/proxyModel.ts` | 239 | managed-proxy client |
| `utils/modelResolver.ts` | 105 | BYOK vs managed resolution |
| `utils/byokFallback.ts` · `utils/apiKeys.ts` · `models.ts` | — | provider key handling, model catalogue |
| `agents/costQuota.ts` · `agents/tokenQuota.ts` · `agents/usage.ts` | — | cost/token quotas, usage accounting |

Domain-free by nature — none of it mentions a resource type, a plan, or a mode verb.

## Why it is last, not first

Rule 1 of the extraction plan: **extract on first real need by a second consumer, never
speculatively.** A package with one consumer is a fork with extra steps. `core`, `ci`, `sandbox`
and `attest` are exempt only because they are the pilot that proves the mechanics — and because
everything else depends on `core`.

Two things also want settling before the code moves:

- **The cut line is client-side only.** The proxy *deployment* is shared, with product-tagged
  usage and per-product quotas. This package is the client, never the service.
- **`agents/usage.ts` is pulled in two directions.** The action's rich logger formats a usage
  summary from `AgentUsage`, which would make `core` depend on `models`. Whichever way that
  resolves, it should be decided when the module actually moves — not pre-empted by a stub.
