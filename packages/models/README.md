# @arkwarden/models

A catalogue of AI model aliases with provider and environment-variable lookup, plus client-side cost and token quotas for bounding a single run.

## Install

```sh
npm install @arkwarden/models
```

Requires Node.js 24 or later. The package is ESM only, ships its own TypeScript declarations and has no runtime dependencies.

## Entry points

There is no root import. Import each module by its subpath, for example `@arkwarden/models/catalog`.

| Subpath | Provides |
| --- | --- |
| `@arkwarden/models/catalog` | The provider table and model aliases, with slug parsing, fallback-aware resolution and credential lookup. |
| `@arkwarden/models/costQuota` | A per-run spending ceiling in US dollars, and parsing of its input. |
| `@arkwarden/models/tokenQuota` | A per-run token ceiling, and parsing of its input. |
| `@arkwarden/models/usage` | The `AgentUsage` record and a cost formatter. |

## Usage

Resolve a model alias to the concrete model it currently points at:

```ts
import {
  getModelEnvVars,
  getModelProvider,
  resolveModelWithWarnings,
} from "@arkwarden/models/catalog";

const slug = "anthropic/claude-opus";

const resolution = resolveModelWithWarnings(slug);
if (resolution === undefined) throw new Error(`unknown model: ${slug}`);

console.log(resolution.alias.resolve); // the concrete model identifier
for (const warning of resolution.warnings) console.warn(warning);

console.log(getModelProvider(slug)); // "anthropic"
console.log(getModelEnvVars(slug)); // names of the credentials the provider accepts
```

Stop a run that spends or consumes too much:

```ts
import { createCostQuota, inspectRunCostQuota, resolveRunCostQuota } from "@arkwarden/models/costQuota";
import { createTokenQuota } from "@arkwarden/models/tokenQuota";

const input = inspectRunCostQuota(process.env.MAX_RUN_COST_USD);
if (input.kind === "invalid") throw new Error(`unreadable cost limit: ${input.raw}`);

const cost = createCostQuota(resolveRunCostQuota(input.kind === "ok" ? input.value : undefined));
const tokens = createTokenQuota(5_000_000);

// Report running totals under a stable key for each attempt, not deltas.
if (cost.observe("attempt-1", 1.25) || tokens.observe("attempt-1", { input: 40_000, output: 8_000 })) {
  console.error(cost.exhausted() ? cost.gap() : tokens.gap());
}
```

## API reference

`catalog`

- `providers` maps each provider key to its display name, credential variable names and models.
- `modelAliases` lists every alias as a `ModelAlias`.
- `parseModel(slug)` splits `provider/model-id` into its parts.
- `resolveModelSlug(slug)` and `resolveCliModel(slug)` return the concrete model identifier, following the fallback chain, or `undefined`.
- `resolveDisplayAlias(slug)` returns the alias a stored slug now stands for.
- `resolveModelWithWarnings(slug)` does the same and adds one warning for each temporary redirect on the way.
- `getModelProvider`, `getProviderDisplayName`, `getModelEnvVars` and `getModelManagedCredentials` look up provider data for a slug.
- `isBedrockAnthropicId(id)` and `isVertexAnthropicId(id)` tell Anthropic models from others in Bedrock and Vertex AI identifiers.
- `BEDROCK_MODEL_ID_ENV`, `VERTEX_MODEL_ID_ENV` and `OPENAI_COMPATIBLE_MODEL_ID_ENV` name the variables read for the bring-your-own-model slugs.

`costQuota`

- `createCostQuota(limit)` returns a `RunCostQuota`.
- `inspectRunCostQuota(raw)` parses a limit string into `absent`, `invalid` or `ok`.
- `resolveRunCostQuota(parsed)` applies the default limit (200 US dollars) when `parsed` is `undefined`.
- `CostQuotaExceededError` and `RUN_COST_QUOTA_INPUT` (`"max_run_cost_usd"`) are the error class and the input name.
- `parseRunCostQuota` is deprecated in favour of `inspectRunCostQuota`.

`tokenQuota`

- `createTokenQuota(limit)` returns a `RunTokenQuota`.
- `inspectRunTokenQuota(raw)` and `resolveRunTokenQuota(parsed)` work as for cost. The default is 10,000,000 tokens.
- `TokenQuotaExceededError`, `RUN_TOKEN_QUOTA_INPUT` (`"max_run_tokens"`) and `CACHE_READ_NOTE` are the error class, the input name and the wording for cache reads.
- `parseRunTokenQuota` is deprecated in favour of `inspectRunTokenQuota`.

`usage`

- `AgentUsage` records input, output and cache token counts and an optional cost for one agent.
- `formatCostUsd(costUsd)` formats a cost with four decimal places.

A quota has `observe(source, total)`, `used()`, `exhausted()`, `gap()`, `unusable()` and `limit`.

## Notes

- Aliases are stable slugs such as `anthropic/claude-opus`. The concrete model identifier behind an alias changes when a new generation ships, so store the slug and resolve it at run time.
- A deprecated alias resolves silently to its replacement. A temporary redirect, where a live alias is served by another model for now, adds a warning so you can tell the user their choice was overridden.
- The `bedrock/byok`, `vertex/byok` and `openai-compatible/byok` slugs are routing entries, not model aliases. The model identifier comes from an environment variable and is never resolved or upgraded for you.
- Quotas are monotonic by source. `observe` takes a running total for a stable source key (an attempt, not a message) and charges only the increase, so it is correct whether a provider reports totals that accumulate, replace or restart.
- A quota latches. Once exhausted it stays exhausted. The run should stop and report itself incomplete, using `gap()` for the message. Do not retry a run stopped by a quota.
- A limit of `0` or `Infinity` means unlimited. `NaN`, negative or non-numeric limits throw a `RangeError` rather than silently disabling the bound.
- A malformed limit input is reported as `invalid`, not as unset. Fail or warn on it, because falling back to the default can be far looser than what was written.
- Observations with no usable figure are charged as zero and counted in `unusable()`. When it is not zero, report the spend as unknown rather than small.
- In the token quota, tokens read from the prompt cache count as a tenth of a token.
- Limits are parsed strictly: `1e2`, `$5` and `2M` are rejected. Underscore separators such as `10_000_000` are accepted.
- Quotas are checked by your code. They bound what you report to them and cannot interrupt a request that is already in flight.

## Versioning

This package follows semantic versioning. While the version is below 1.0.0, a minor release may contain breaking changes, so use a tilde range or an exact version if you need stability.

## Licence

AGPL-3.0-or-later. See [LICENSE](./LICENSE).
