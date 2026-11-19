/**
 * model alias registry.
 *
 * slugs use the format `provider/model-id` (e.g. "anthropic/claude-opus").
 * bump `resolve` when a new model generation ships — the alias (slug) stays stable.
 */

// ── types ──────────────────────────────────────────────────────────────────────

/**
 * routing discriminant for entries whose `resolve` is dynamic — looked up
 * from a separate env var at run time rather than fixed in the catalog.
 *
 * `"bedrock"` means the actual model ID comes from `BEDROCK_MODEL_ID`
 * (an AWS-canonical Bedrock model ID like `eu.anthropic.claude-opus-4-7`
 * or `amazon.nova-pro-v1:0`). `"vertex"` means the actual model ID comes
 * from `VERTEX_MODEL_ID` (a Vertex AI model ID like
 * `claude-opus-4-1@20250805` or `gemini-2.5-pro`). enterprise hosted-model
 * customers self-select for version control — silent alias bumps would break
 * compliance review, model-access enrollment, and provisioned-throughput
 * contracts. so the single `bedrock/byok` and `vertex/byok` entries are
 * routing slugs, not model aliases: the harness reads the backend-specific
 * env var and routes to claude-code for Anthropic IDs or opencode for
 * everything else.
 *
 * `"openai-compatible"` means the actual model ID comes from
 * `OPENAI_COMPATIBLE_MODEL_ID` and the endpoint from `OPENAI_COMPATIBLE_BASE_URL`
 * — a bring-your-own OpenAI-compatible server (a self-hosted vLLM / Ollama / TGI,
 * a HuggingFace Inference Endpoint, Azure OpenAI, …). It always routes through
 * opencode's custom-provider block (the AI SDK's `@ai-sdk/openai-compatible`
 * adapter); claude-code is never involved.
 */
type ModelRouting = "bedrock" | "vertex" | "openai-compatible";

/** see `ModelAlias.fallbackKind`. */
export type FallbackKind = "deprecated" | "temporary";

export interface ModelAlias {
  /** stable alias stored in DB, e.g. "anthropic/claude-opus" */
  slug: string;
  /** provider key (matches providers keys) */
  provider: string;
  /** human-readable name shown in dropdowns */
  displayName: string;
  /** concrete models.dev specifier, e.g. "anthropic/claude-opus-4-6". sentinel for routing entries — never passed to a CLI directly. */
  resolve: string;
  /** full models.dev specifier for the OpenRouter equivalent (undefined for free models and routing entries) */
  openRouterResolve: string | undefined;
  /** top-tier pick for this provider — preferred during auto-select */
  preferred: boolean;
  /** whether this alias is free and requires no API key */
  isFree: boolean;
  /** slug of the model this alias resolves to instead. Whether that means
   * "retired" or "temporarily redirected" is `fallbackKind`. */
  fallback: string | undefined;
  /** why `fallback` is set. `"deprecated"`: the alias is retired and the
   * fallback is its permanent replacement, so resolving through it is silent.
   * `"temporary"`: the alias is a live, selectable choice that is redirected
   * for now (the provider does not serve it reliably yet), so a host should
   * tell the operator their choice was overridden — see
   * `resolveModelWithWarnings`. undefined when there is no fallback. */
  fallbackKind: FallbackKind | undefined;
  /** ISO date (YYYY-MM-DD) by which a `"temporary"` fallback must be re-checked
   * and removed or renewed. A test fails once it passes. undefined otherwise. */
  fallbackReviewBy: string | undefined;
  /** dynamic-resolution discriminant — see ModelRouting docs */
  routing: ModelRouting | undefined;
  /** alias key (within same provider) of the cheaper sibling loupe should
   * use as its lens-fanout subagent. e.g. claude-opus → "claude-sonnet". */
  subagentModel: string | undefined;
  /** hide from selectable lists (UI dropdowns, CLI pickers). does NOT affect
   * resolution — for that use `fallback`. used for internal-only tier targets
   * (e.g. gpt-5.4 as a subagent target without exposing it to users). */
  hidden: boolean;
}

interface ModelDef {
  displayName: string;
  /** concrete models.dev specifier, e.g. "anthropic/claude-opus-4-6" */
  resolve: string;
  /** full models.dev specifier for the OpenRouter equivalent, e.g. "openrouter/anthropic/claude-opus-4.6" */
  openRouterResolve?: string;
  preferred?: boolean;
  envVars?: readonly string[];
  isFree?: boolean;
  /** slug of a replacement model. On its own it marks this model deprecated;
   * with `fallbackReviewBy` it is a temporary redirect instead. */
  fallback?: string;
  /** ISO date (YYYY-MM-DD). Set it to mark `fallback` as a TEMPORARY redirect
   * of a model that is still offered, rather than a deprecation. It is the date
   * by which someone must re-check and either drop the fallback or renew the
   * date, so a redirect cannot be forgotten. */
  fallbackReviewBy?: string;
  /** dynamic-resolution discriminant — see ModelRouting docs */
  routing?: ModelRouting;
  /** alias key (within same provider) of the cheaper sibling loupe should
   * use as its lens-fanout subagent (e.g. claude-opus → "claude-sonnet"). */
  subagentModel?: string;
  /** hide from selectable lists. does NOT affect resolution; for that use `fallback`. */
  hidden?: boolean;
}

export interface ProviderConfig {
  displayName: string;
  envVars: readonly string[];
  /** credentials authored only via `infraweaver auth <provider>` — never
   * user-facing in `init`, never documented as a manual GHA secret. counted
   * for hasAnyKey / log-redaction purposes but excluded from any prompt /
   * paste flow. CLI-managed magic. */
  managedCredentials?: readonly string[];
  models: Record<string, ModelDef>;
}

// ── provider + model definitions ────────────────────────────────────────────────

function provider(config: ProviderConfig): ProviderConfig {
  return config;
}

export const providers = {
  anthropic: provider({
    displayName: "Anthropic",
    envVars: ["ANTHROPIC_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN"],
    models: {
      // Claude Fable is access-gated on Anthropic: many BYOK keys can't invoke
      // it, so auto-selecting it as the Anthropic default 404s on the first model
      // call (matches the upstream pullfrog fix that demoted it). So it is
      // `hidden` — never auto-selected and absent from the pickers — but NOT
      // deprecated: a `fallback` would also turn an explicit `claude-fable`
      // request into Opus without a word, and a run must use the model it was
      // asked for. Unhide it once access is broad. Zen meters Fable like any
      // other model — `opencode/claude-fable` below reaches it today.
      "claude-fable": {
        displayName: "Claude Fable",
        resolve: "anthropic/claude-fable-5-1",
        // rolling alias: OpenRouter's catalog lags brand-new pinned versions
        // (claude-fable-5-1 is not indexed), so track ~…-latest.
        openRouterResolve: "openrouter/~anthropic/claude-fable-latest",
        hidden: true,
        subagentModel: "claude-sonnet",
      },
      "claude-opus": {
        displayName: "Claude Opus",
        resolve: "anthropic/claude-opus-5-5",
        openRouterResolve: "openrouter/anthropic/claude-opus-5.5",
        preferred: true,
        subagentModel: "claude-sonnet",
      },
      "claude-sonnet": {
        displayName: "Claude Sonnet",
        resolve: "anthropic/claude-sonnet-5-5",
        openRouterResolve: "openrouter/anthropic/claude-sonnet-5.5",
      },
      "claude-haiku": {
        displayName: "Claude Haiku",
        resolve: "anthropic/claude-haiku-4-5",
        openRouterResolve: "openrouter/anthropic/claude-haiku-4.5",
      },
    },
  }),
  openai: provider({
    displayName: "OpenAI",
    envVars: ["OPENAI_API_KEY"],
    managedCredentials: ["CODEX_AUTH_JSON"],
    models: {
      // GPT-6's flagship tier, priced 2.5x Sol. selectable but not preferred:
      // Sol stays the auto-select target the way opus does beside fable — an
      // explicit Astra pick spends Astra money.
      "gpt-astra": {
        displayName: "GPT Astra",
        resolve: "openai/gpt-6-astra",
        openRouterResolve: "openrouter/openai/gpt-6-astra",
        subagentModel: "gpt-sol",
      },
      // Sol/Terra/Luna are OpenAI's durable capability tiers, so they ARE the
      // brand-tier names the slug convention asks for — the pre-5.6 `gpt` /
      // `gpt-mini` slugs are holdovers from the retired GPT / GPT Mini tiering
      // and are carried below as deprecated aliases.
      "gpt-sol": {
        displayName: "GPT Sol",
        resolve: "openai/gpt-6-sol",
        openRouterResolve: "openrouter/openai/gpt-6-sol",
        preferred: true,
      },
      // gpt-5.6's balanced mid-tier, selectable on its own. It is NOT Sol's
      // subagent: GPT-6 Sol costs less per output token than 5.6 Terra, so Sol
      // reviews with itself until a GPT-6 Terra ships. GPT-6 has no Terra tier
      // on any route here yet, so this stays on 5.6.
      "gpt-terra": {
        displayName: "GPT Terra",
        resolve: "openai/gpt-5.6-terra",
        openRouterResolve: "openrouter/openai/gpt-5.6-terra",
      },
      "gpt-luna": {
        displayName: "GPT Luna",
        resolve: "openai/gpt-6-luna",
        openRouterResolve: "openrouter/openai/gpt-6-luna",
      },
      // the maximum-reasoning tier has no gpt-5.6 successor on the direct API
      // (models.dev carries no 5.6 "-pro" id), so this stays a live alias on
      // 5.5 Pro rather than folding a $30/$180 pick forward onto Sol.
      "gpt-pro": {
        displayName: "GPT Pro",
        resolve: "openai/gpt-5.5-pro",
        openRouterResolve: "openrouter/openai/gpt-5.5-pro",
        subagentModel: "gpt-sol",
      },
      // pre-5.6 tier slugs. the tiers themselves were renamed Sol/Luna, so these
      // fold forward rather than describing anything that still runs. UI display
      // sites resolve to the terminal alias's label (so dropdown trigger + PR
      // footers show "GPT Sol" / "GPT Luna", not the historical name).
      gpt: {
        displayName: "GPT",
        resolve: "openai/gpt-5.5",
        openRouterResolve: "openrouter/openai/gpt-5.5",
        fallback: "openai/gpt-sol",
      },
      "gpt-mini": {
        displayName: "GPT Mini",
        resolve: "openai/gpt-5.4-mini",
        openRouterResolve: "openrouter/openai/gpt-5.4-mini",
        fallback: "openai/gpt-luna",
      },
      // dropped hidden subagent tier — folds stored pins forward to Sol.
      "gpt-5.4": {
        displayName: "GPT 5.4",
        resolve: "openai/gpt-5.4",
        openRouterResolve: "openrouter/openai/gpt-5.4",
        fallback: "openai/gpt-sol",
      },
      // legacy aliases — openai unified the codex line into the main GPT family
      // and is shutting down every "-codex" snapshot on 2026-07-23. transparently
      // upgrade existing users via the fallback chain.
      "gpt-codex": {
        displayName: "GPT Codex",
        resolve: "openai/gpt-5.3-codex",
        openRouterResolve: "openrouter/openai/gpt-5.3-codex",
        fallback: "openai/gpt-sol",
      },
      "gpt-codex-mini": {
        displayName: "GPT Codex Mini",
        resolve: "openai/gpt-5.1-codex-mini",
        openRouterResolve: "openrouter/openai/gpt-5.1-codex-mini",
        fallback: "openai/gpt-luna",
      },
      o3: {
        displayName: "O3",
        resolve: "openai/o3",
        openRouterResolve: "openrouter/openai/o3",
      },
    },
  }),
  google: provider({
    displayName: "Google",
    envVars: ["GEMINI_API_KEY", "GOOGLE_GENERATIVE_AI_API_KEY"],
    models: {
      "gemini-pro": {
        displayName: "Gemini Pro",
        resolve: "google/gemini-3.1-pro-preview",
        openRouterResolve: "openrouter/google/gemini-3.1-pro-preview",
        preferred: true,
        // Inherit (subagents stay on Pro). Google has no in-between tier;
        // dropping to Flash for review work was a meaningful capability cliff
        // (Flash missed the catastrophic camelCase/snake_case mismatch in
        // the v4 e2e test). Pro is cost-effective enough to use for both
        // orchestrator and lenses.
      },
      "gemini-flash": {
        displayName: "Gemini Flash",
        resolve: "google/gemini-3.8-flash",
        openRouterResolve: "openrouter/google/gemini-3.8-flash",
      },
    },
  }),
  xai: provider({
    displayName: "xAI",
    envVars: ["XAI_API_KEY"],
    models: {
      grok: {
        displayName: "Grok",
        resolve: "xai/grok-4.7",
        openRouterResolve: "openrouter/x-ai/grok-4.7",
        preferred: true,
      },
      // legacy aliases — xAI retired the entire fast/code-fast line on
      // 2026-05-15 (https://docs.x.ai/developers/migration/may-15-deprecation)
      // and now redirects every deprecated text-model slug to the current Grok
      // at standard pricing. fall back to the live `xai/grok` so the alias
      // chain resolves to grok-4.7 for both direct-key and OpenRouter users.
      "grok-fast": {
        displayName: "Grok Fast",
        resolve: "xai/grok-4-1-fast",
        openRouterResolve: "openrouter/x-ai/grok-4.7",
        fallback: "xai/grok",
      },
      "grok-code-fast": {
        displayName: "Grok Code Fast",
        resolve: "xai/grok-code-fast-1",
        openRouterResolve: "openrouter/x-ai/grok-4.7",
        fallback: "xai/grok",
      },
    },
  }),
  deepseek: provider({
    displayName: "DeepSeek",
    envVars: ["DEEPSEEK_API_KEY"],
    models: {
      // DeepSeek upgrades the direct `deepseek-v4-pro` API model in place, so
      // the direct resolve needs no version. OpenRouter instead forked the 0813
      // release into its own id and left the April preview live under the
      // unversioned one at 2.7x the input and 27x the cache-read rate — and
      // that side is what OSS and Router runs use (`DEFAULT_PROXY_MODEL`).
      // there is no `~deepseek/*-pro-latest` pointer to track, so this one is
      // a dated pin; the catalog drift test catches the next release.
      "deepseek-pro": {
        displayName: "DeepSeek Pro",
        resolve: "deepseek/deepseek-v4-pro",
        openRouterResolve: "openrouter/deepseek/deepseek-v4-pro-0813",
        preferred: true,
      },
      // V4.1-Flash (2026-09-10) retired `deepseek-v4-flash`; DeepSeek's API now
      // lists the unversioned `deepseek-flash`, so the direct resolve is the
      // rolling id. OpenRouter carries V4.1 as its own id — its
      // `~deepseek/deepseek-v4-flash-latest` pointer still serves the retired
      // V4, and the bare `deepseek-v4-flash` there is the April preview — so
      // this is a dated pin; the catalog drift test catches the next release.
      "deepseek-flash": {
        displayName: "DeepSeek Flash",
        resolve: "deepseek/deepseek-flash",
        openRouterResolve: "openrouter/deepseek/deepseek-v4.1-flash",
      },
      // legacy aliases — deepseek retires these on 2026-07-24; transparently
      // upgrade existing users to the v4 family via the fallback chain.
      "deepseek-reasoner": {
        displayName: "DeepSeek Reasoner",
        resolve: "deepseek/deepseek-reasoner",
        openRouterResolve: "openrouter/deepseek/deepseek-v3.2",
        fallback: "deepseek/deepseek-pro",
      },
      "deepseek-chat": {
        displayName: "DeepSeek Chat",
        resolve: "deepseek/deepseek-chat",
        openRouterResolve: "openrouter/deepseek/deepseek-v3.2",
        fallback: "deepseek/deepseek-flash",
      },
    },
  }),
  moonshotai: provider({
    displayName: "Moonshot AI",
    envVars: ["MOONSHOT_API_KEY"],
    models: {
      // Moonshot's 1M-context reasoning flagship — pricier than K2, so it is
      // the preferred BYOK pick; K2 stays the cheaper lens-fanout subagent.
      "kimi-k3": {
        displayName: "Kimi K3",
        resolve: "moonshotai/kimi-k3",
        openRouterResolve: "openrouter/moonshotai/kimi-k3",
        preferred: true,
        subagentModel: "kimi-k2",
      },
      "kimi-k2": {
        displayName: "Kimi K2",
        resolve: "moonshotai/kimi-k2.7-code",
        openRouterResolve: "openrouter/moonshotai/kimi-k2.7-code",
      },
    },
  }),
  opencode: provider({
    displayName: "OpenCode",
    envVars: ["OPENCODE_API_KEY"],
    models: {
      "big-pickle": {
        displayName: "Big Pickle",
        resolve: "opencode/big-pickle",
        preferred: true,
        envVars: [],
        isFree: true,
      },
      // Zen meters Fable like any other model, so this route reaches it without
      // the Anthropic access grant `anthropic/claude-fable` still needs.
      "claude-fable": {
        displayName: "Claude Fable",
        resolve: "opencode/claude-fable-5-1",
        openRouterResolve: "openrouter/~anthropic/claude-fable-latest",
        subagentModel: "claude-sonnet",
      },
      // TEMPORARY fallback (`fallbackReviewBy` marks it so) — clear it ONLY when
      // opus completes a run through opencode, never when the endpoint merely
      // answers. Re-checked 2026-11-19: Zen LISTS claude-opus-5-5 and the
      // catalogue drift check is green, which is the same evidence that proved
      // nothing in September, so the fallback stays until a run completes. Zen LISTS
      // claude-opus-5 in /zen/v1/models (so the drift test passes) and the raw
      // endpoint returns 200, but upstream measured `opencode run --model
      // opencode/claude-opus-5` emitting nothing for 240s in CI as late as
      // 2026-09-03: opencode retries above the AI SDK with no part.updated, so
      // a run just produces nothing until it is killed. A raw-endpoint 200 is
      // not runtime availability. The move to claude-opus-5-5 proves nothing
      // either way: the fallback stays until a run completes on the new id.
      "claude-opus": {
        displayName: "Claude Opus",
        resolve: "opencode/claude-opus-5-5",
        openRouterResolve: "openrouter/anthropic/claude-opus-5.5",
        subagentModel: "claude-sonnet",
        fallback: "opencode/claude-sonnet",
        // a test fails after this date: run opus through opencode, then drop the
        // fallback if it completes, or renew the date with the new evidence.
        fallbackReviewBy: "2026-12-19",
      },
      "claude-sonnet": {
        displayName: "Claude Sonnet",
        resolve: "opencode/claude-sonnet-5-5",
        openRouterResolve: "openrouter/anthropic/claude-sonnet-5.5",
      },
      "claude-haiku": {
        displayName: "Claude Haiku",
        resolve: "opencode/claude-haiku-4-5",
        openRouterResolve: "openrouter/anthropic/claude-haiku-4.5",
      },
      // GPT-6 flagship — see openai above. on Zen's served list.
      "gpt-astra": {
        displayName: "GPT Astra",
        resolve: "opencode/gpt-6-astra",
        openRouterResolve: "openrouter/openai/gpt-6-astra",
        subagentModel: "gpt-sol",
      },
      "gpt-sol": {
        displayName: "GPT Sol",
        resolve: "opencode/gpt-6-sol",
        openRouterResolve: "openrouter/openai/gpt-6-sol",
      },
      // see openai/gpt-terra — no GPT-6 Terra tier yet, so this stays on 5.6.
      "gpt-terra": {
        displayName: "GPT Terra",
        resolve: "opencode/gpt-5.6-terra",
        openRouterResolve: "openrouter/openai/gpt-5.6-terra",
      },
      "gpt-luna": {
        displayName: "GPT Luna",
        resolve: "opencode/gpt-6-luna",
        openRouterResolve: "openrouter/openai/gpt-6-luna",
      },
      // see openai/gpt-pro — stays live on 5.5 Pro.
      "gpt-pro": {
        displayName: "GPT Pro",
        resolve: "opencode/gpt-5.5-pro",
        openRouterResolve: "openrouter/openai/gpt-5.5-pro",
        subagentModel: "gpt-sol",
      },
      // pre-5.6 tier slugs — see openai provider above.
      gpt: {
        displayName: "GPT",
        resolve: "opencode/gpt-5.5",
        openRouterResolve: "openrouter/openai/gpt-5.5",
        fallback: "opencode/gpt-sol",
      },
      "gpt-mini": {
        displayName: "GPT Mini",
        resolve: "opencode/gpt-5.4-mini",
        openRouterResolve: "openrouter/openai/gpt-5.4-mini",
        fallback: "opencode/gpt-luna",
      },
      "gpt-5.4": {
        displayName: "GPT 5.4",
        resolve: "opencode/gpt-5.4",
        openRouterResolve: "openrouter/openai/gpt-5.4",
        fallback: "opencode/gpt-sol",
      },
      // legacy aliases — see openai provider above for context.
      "gpt-codex": {
        displayName: "GPT Codex",
        resolve: "opencode/gpt-5.3-codex",
        openRouterResolve: "openrouter/openai/gpt-5.3-codex",
        fallback: "opencode/gpt-sol",
      },
      "gpt-codex-mini": {
        displayName: "GPT Codex Mini",
        resolve: "opencode/gpt-5.1-codex-mini",
        openRouterResolve: "openrouter/openai/gpt-5.1-codex-mini",
        fallback: "opencode/gpt-luna",
      },
      "gemini-pro": {
        displayName: "Gemini Pro",
        // Zen dropped gemini-3.1-pro; its Pro-tier Gemini is now the Gemini 4
        // line (argon, carbon, hydrogen, neon). Carbon is the newest reasoning
        // flagship Zen lists, at the same $2 / $10 as 3.1 Pro on OpenRouter.
        // The OpenRouter route below still serves 3.1 Pro Preview.
        resolve: "opencode/gemini-4-carbon",
        openRouterResolve: "openrouter/google/gemini-3.1-pro-preview",
        // Inherit — see google/gemini-pro for rationale.
      },
      "gemini-flash": {
        displayName: "Gemini Flash",
        resolve: "opencode/gemini-3.8-flash",
        openRouterResolve: "openrouter/google/gemini-3.8-flash",
      },
      grok: {
        displayName: "Grok",
        resolve: "opencode/grok-4.7",
        openRouterResolve: "openrouter/x-ai/grok-4.7",
      },
      "kimi-k3": {
        displayName: "Kimi K3",
        resolve: "opencode/kimi-k3",
        openRouterResolve: "openrouter/moonshotai/kimi-k3",
        subagentModel: "kimi-k2",
      },
      // Zen dropped K2.6 and now lists K2.7-code as its K2 deployment.
      "kimi-k2": {
        displayName: "Kimi K2",
        resolve: "opencode/kimi-k2.7-code",
        openRouterResolve: "openrouter/moonshotai/kimi-k2.7-code",
      },
      "minimax-m3": {
        displayName: "MiniMax M3",
        resolve: "opencode/minimax-m3",
        openRouterResolve: "openrouter/minimax/minimax-m3",
      },
      "minimax-m2.5": {
        displayName: "MiniMax M2.5",
        resolve: "opencode/minimax-m2.5",
        openRouterResolve: "openrouter/minimax/minimax-m2.5",
      },
      "gpt-5-nano": {
        displayName: "GPT Nano",
        resolve: "opencode/gpt-5-nano",
        openRouterResolve: "openrouter/openai/gpt-5-nano",
      },
      "mimo-v2-pro-free": {
        displayName: "MiMo V2 Pro",
        resolve: "opencode/mimo-v2-pro-free",
        envVars: [],
        isFree: true,
        fallback: "opencode/big-pickle",
      },
      "minimax-m2.5-free": {
        displayName: "MiniMax M2.5",
        resolve: "opencode/minimax-m2.5-free",
        envVars: [],
        isFree: true,
        fallback: "opencode/big-pickle",
        hidden: true,
      },
    },
  }),
  bedrock: provider({
    displayName: "Amazon Bedrock",
    envVars: ["AWS_BEARER_TOKEN_BEDROCK", "AWS_REGION", "BEDROCK_MODEL_ID"],
    models: {
      // single routing entry — the actual Bedrock model ID is read from
      // BEDROCK_MODEL_ID at run time. see ModelRouting docs for why we
      // don't catalog individual Bedrock models.
      byok: {
        displayName: "Amazon Bedrock",
        resolve: "bedrock",
        routing: "bedrock",
      },
    },
  }),
  vertex: provider({
    displayName: "Google Vertex AI",
    envVars: [
      "VERTEX_SERVICE_ACCOUNT_JSON",
      "GOOGLE_CLOUD_PROJECT",
      "VERTEX_LOCATION",
      "VERTEX_MODEL_ID",
    ],
    models: {
      // single routing entry — the actual Vertex AI model ID is read from
      // VERTEX_MODEL_ID at run time. see ModelRouting docs for why we don't
      // catalog individual Vertex models.
      byok: {
        displayName: "Google Vertex AI",
        resolve: "vertex",
        routing: "vertex",
      },
    },
  }),
  "openai-compatible": provider({
    displayName: "OpenAI-compatible endpoint",
    envVars: [
      "OPENAI_COMPATIBLE_BASE_URL",
      "OPENAI_COMPATIBLE_API_KEY",
      "OPENAI_COMPATIBLE_MODEL_ID",
    ],
    models: {
      // single routing entry — the endpoint comes from OPENAI_COMPATIBLE_BASE_URL
      // and the model ID from OPENAI_COMPATIBLE_MODEL_ID at run time. lets a user
      // point Infraweaver at any OpenAI-compatible server (self-hosted vLLM / Ollama
      // / TGI, a HuggingFace Inference Endpoint, Azure OpenAI, …). always runs on
      // opencode's custom-provider block — see ModelRouting docs.
      byok: {
        displayName: "OpenAI-compatible endpoint",
        resolve: "openai-compatible",
        routing: "openai-compatible",
      },
    },
  }),
  openrouter: provider({
    displayName: "OpenRouter",
    envVars: ["OPENROUTER_API_KEY"],
    models: {
      "claude-opus": {
        displayName: "Claude Opus",
        resolve: "openrouter/anthropic/claude-opus-5.5",
        openRouterResolve: "openrouter/anthropic/claude-opus-5.5",
        preferred: true,
        subagentModel: "claude-sonnet",
      },
      "claude-sonnet": {
        displayName: "Claude Sonnet",
        resolve: "openrouter/anthropic/claude-sonnet-5.5",
        openRouterResolve: "openrouter/anthropic/claude-sonnet-5.5",
      },
      "claude-haiku": {
        displayName: "Claude Haiku",
        resolve: "openrouter/anthropic/claude-haiku-4.5",
        openRouterResolve: "openrouter/anthropic/claude-haiku-4.5",
      },
      // GPT-6 flagship — see openai above.
      "gpt-astra": {
        displayName: "GPT Astra",
        resolve: "openrouter/openai/gpt-6-astra",
        openRouterResolve: "openrouter/openai/gpt-6-astra",
        subagentModel: "gpt-sol",
      },
      // pinned to explicit versioned ids (not the `~openai/gpt-<tier>-latest`
      // rolling aliases): a rolling pointer moves when OpenRouter re-points it,
      // not when this catalog does, so it would silently diverge the chosen
      // tiers from the direct and Zen routes.
      "gpt-sol": {
        displayName: "GPT Sol",
        resolve: "openrouter/openai/gpt-6-sol",
        openRouterResolve: "openrouter/openai/gpt-6-sol",
      },
      // see openai/gpt-terra — no GPT-6 Terra tier yet, so this stays on 5.6.
      "gpt-terra": {
        displayName: "GPT Terra",
        resolve: "openrouter/openai/gpt-5.6-terra",
        openRouterResolve: "openrouter/openai/gpt-5.6-terra",
      },
      "gpt-luna": {
        displayName: "GPT Luna",
        resolve: "openrouter/openai/gpt-6-luna",
        openRouterResolve: "openrouter/openai/gpt-6-luna",
      },
      // see openai/gpt-pro — stays live on 5.5 Pro.
      "gpt-pro": {
        displayName: "GPT Pro",
        resolve: "openrouter/openai/gpt-5.5-pro",
        openRouterResolve: "openrouter/openai/gpt-5.5-pro",
        subagentModel: "gpt-sol",
      },
      // pre-5.6 tier slugs — see openai provider above.
      gpt: {
        displayName: "GPT",
        resolve: "openrouter/openai/gpt-5.5",
        openRouterResolve: "openrouter/openai/gpt-5.5",
        fallback: "openrouter/gpt-sol",
      },
      "gpt-mini": {
        displayName: "GPT Mini",
        resolve: "openrouter/openai/gpt-5.4-mini",
        openRouterResolve: "openrouter/openai/gpt-5.4-mini",
        fallback: "openrouter/gpt-luna",
      },
      "gpt-5.4": {
        displayName: "GPT 5.4",
        resolve: "openrouter/openai/gpt-5.4",
        openRouterResolve: "openrouter/openai/gpt-5.4",
        fallback: "openrouter/gpt-sol",
      },
      // legacy aliases — see openai provider for context.
      "gpt-codex": {
        displayName: "GPT Codex",
        resolve: "openrouter/openai/gpt-5.3-codex",
        openRouterResolve: "openrouter/openai/gpt-5.3-codex",
        fallback: "openrouter/gpt-sol",
      },
      "gpt-codex-mini": {
        displayName: "GPT Codex Mini",
        resolve: "openrouter/openai/gpt-5.1-codex-mini",
        openRouterResolve: "openrouter/openai/gpt-5.1-codex-mini",
        fallback: "openrouter/gpt-luna",
      },
      // OpenRouter no longer lists openai/o4-mini (only the :batch variant) — retired
      // alongside the other pre-6 minis.
      "o4-mini": {
        displayName: "O4 Mini",
        resolve: "openrouter/openai/o4-mini",
        openRouterResolve: "openrouter/openai/o4-mini",
        fallback: "openrouter/gpt-luna",
      },
      "gemini-pro": {
        displayName: "Gemini Pro",
        resolve: "openrouter/google/gemini-3.1-pro-preview",
        openRouterResolve: "openrouter/google/gemini-3.1-pro-preview",
        // Inherit — see google/gemini-pro for rationale.
      },
      "gemini-flash": {
        displayName: "Gemini Flash",
        resolve: "openrouter/google/gemini-3.8-flash",
        openRouterResolve: "openrouter/google/gemini-3.8-flash",
      },
      grok: {
        displayName: "Grok",
        resolve: "openrouter/x-ai/grok-4.7",
        openRouterResolve: "openrouter/x-ai/grok-4.7",
      },
      // dated pin + rolling pointer — see deepseek provider for the fork trap.
      "deepseek-pro": {
        displayName: "DeepSeek Pro",
        resolve: "openrouter/deepseek/deepseek-v4-pro-0813",
        openRouterResolve: "openrouter/deepseek/deepseek-v4-pro-0813",
      },
      "deepseek-flash": {
        displayName: "DeepSeek Flash",
        resolve: "openrouter/deepseek/deepseek-v4.1-flash",
        openRouterResolve: "openrouter/deepseek/deepseek-v4.1-flash",
      },
      // legacy alias — deepseek retires this on 2026-07-24; transparently
      // upgrade existing users to the v4 family via the fallback chain.
      "deepseek-chat": {
        displayName: "DeepSeek Chat",
        resolve: "openrouter/deepseek/deepseek-v3.2",
        openRouterResolve: "openrouter/deepseek/deepseek-v3.2",
        fallback: "openrouter/deepseek-flash",
      },
      "kimi-k3": {
        displayName: "Kimi K3",
        resolve: "openrouter/moonshotai/kimi-k3",
        openRouterResolve: "openrouter/moonshotai/kimi-k3",
        subagentModel: "kimi-k2",
      },
      "kimi-k2": {
        displayName: "Kimi K2",
        resolve: "openrouter/moonshotai/kimi-k2.7-code",
        openRouterResolve: "openrouter/moonshotai/kimi-k2.7-code",
      },
      "minimax-m3": {
        displayName: "MiniMax M3",
        resolve: "openrouter/minimax/minimax-m3",
        openRouterResolve: "openrouter/minimax/minimax-m3",
      },
      "minimax-m2.5": {
        displayName: "MiniMax M2.5",
        resolve: "openrouter/minimax/minimax-m2.5",
        openRouterResolve: "openrouter/minimax/minimax-m2.5",
      },
    },
  }),
  vercel: provider({
    // Vercel AI Gateway — one key serves every model it fronts. model IDs use
    // the models.dev `vercel` catalog's own naming (dotted versions, e.g.
    // `anthropic/claude-haiku-4.5`), so a `resolve` here carries a nested slash
    // the way OpenRouter ones do. deliberately no `openRouterResolve`: a
    // gateway pick is BYOK-only — silently rerouting it over the Router proxy
    // would bill the wallet for traffic the user pointed at their own gateway.
    // the gateway itself is US-operated: an EU-residency requirement is served
    // by Bedrock / Vertex / Azure, not by this route.
    displayName: "Vercel AI Gateway",
    envVars: ["AI_GATEWAY_API_KEY"],
    models: {
      "claude-opus": {
        displayName: "Claude Opus",
        resolve: "vercel/anthropic/claude-opus-5.5",
        preferred: true,
        subagentModel: "claude-sonnet",
      },
      "claude-sonnet": {
        displayName: "Claude Sonnet",
        resolve: "vercel/anthropic/claude-sonnet-5.5",
      },
      "claude-haiku": {
        displayName: "Claude Haiku",
        resolve: "vercel/anthropic/claude-haiku-4.5",
      },
      "gpt-astra": {
        displayName: "GPT Astra",
        resolve: "vercel/openai/gpt-6-astra",
        subagentModel: "gpt-sol",
      },
      "gpt-sol": {
        displayName: "GPT Sol",
        resolve: "vercel/openai/gpt-6-sol",
      },
      // see openai/gpt-terra — no GPT-6 Terra tier yet, so this stays on 5.6.
      "gpt-terra": {
        displayName: "GPT Terra",
        resolve: "vercel/openai/gpt-5.6-terra",
      },
      "gpt-luna": {
        displayName: "GPT Luna",
        resolve: "vercel/openai/gpt-6-luna",
      },
      "gemini-pro": {
        displayName: "Gemini Pro",
        resolve: "vercel/google/gemini-3.1-pro-preview",
      },
      "gemini-flash": {
        displayName: "Gemini Flash",
        resolve: "vercel/google/gemini-3.8-flash",
      },
      "deepseek-pro": {
        displayName: "DeepSeek Pro",
        resolve: "vercel/deepseek/deepseek-v4-pro-0813",
      },
      "deepseek-flash": {
        displayName: "DeepSeek Flash",
        resolve: "vercel/deepseek/deepseek-v4.1-flash",
      },
      "kimi-k3": {
        displayName: "Kimi K3",
        resolve: "vercel/moonshotai/kimi-k3",
      },
    },
  }),
} satisfies Record<string, ProviderConfig>;

export type ModelProvider = keyof typeof providers;

// ── slug parsing ───────────────────────────────────────────────────────────────

export function parseModel(slug: string): { provider: string; model: string } {
  const slashIdx = slug.indexOf("/");
  if (slashIdx === -1) {
    throw new Error(`invalid model slug "${slug}" — expected "provider/model"`);
  }
  return { provider: slug.slice(0, slashIdx), model: slug.slice(slashIdx + 1) };
}

export function getModelProvider(slug: string): string {
  return parseModel(slug).provider;
}

export function getProviderDisplayName(slug: string): string | undefined {
  const parsed = parseModel(slug);
  return (providers as Record<string, ProviderConfig>)[parsed.provider]?.displayName;
}

export function getModelEnvVars(slug: string): string[] {
  const parsed = parseModel(slug);
  const providerConfig = (providers as Record<string, ProviderConfig>)[parsed.provider];
  if (!providerConfig) {
    return [];
  }

  const modelConfig = providerConfig.models[parsed.model];
  if (modelConfig?.envVars) {
    return modelConfig.envVars.slice();
  }

  return providerConfig.envVars.slice();
}

/** managed credentials are authored only via `infraweaver auth <provider>` — they
 * count as "configured" for hasAnyKey-style UI checks but are never offered as
 * a manual-paste option in `init` or the AgentSettings env-var button row.
 * see `provider.managedCredentials`. */
export function getModelManagedCredentials(slug: string): string[] {
  const parsed = parseModel(slug);
  const providerConfig = (providers as Record<string, ProviderConfig>)[parsed.provider];
  return providerConfig?.managedCredentials?.slice() ?? [];
}

// ── derived flat list ──────────────────────────────────────────────────────────

export const modelAliases: ModelAlias[] = Object.entries(providers).flatMap(
  ([providerKey, config]) =>
    Object.entries(config.models).map(([modelId, def]) => ({
      slug: `${providerKey}/${modelId}`,
      provider: providerKey,
      displayName: def.displayName,
      resolve: def.resolve,
      openRouterResolve: def.openRouterResolve,
      preferred: def.preferred ?? false,
      isFree: def.isFree ?? false,
      fallback: def.fallback,
      fallbackKind: def.fallback ? (def.fallbackReviewBy ? "temporary" : "deprecated") : undefined,
      fallbackReviewBy: def.fallbackReviewBy,
      routing: def.routing,
      // subagentModel is stored as an alias key local to the provider; expand
      // here to a fully-qualified slug so callers can look up the target alias
      // directly without re-deriving the provider.
      subagentModel: def.subagentModel ? `${providerKey}/${def.subagentModel}` : undefined,
      hidden: def.hidden ?? false,
    })),
);

/** OpenRouter target when Router or OSS funding is active and `repo.model` is null. */
const defaultProxyAlias = modelAliases.find((a) => a.slug === "deepseek/deepseek-pro");
if (!defaultProxyAlias?.openRouterResolve) {
  throw new Error("DEFAULT_PROXY_MODEL: deepseek/deepseek-pro missing openRouterResolve");
}
export const DEFAULT_PROXY_MODEL = defaultProxyAlias.openRouterResolve;
const defaultProxyDisplayName = defaultProxyAlias.displayName;

/** short label for the model auto-select picks today (console hint copy). */
export function getAutoSelectHintModel(): string {
  return defaultProxyDisplayName;
}

// ── resolution ─────────────────────────────────────────────────────────────────

/**
 * resolve a model slug to its concrete models.dev specifier (e.g.
 * "anthropic/claude-opus-4-6"), following the fallback chain — so a retired
 * alias never yields a retired id. Same as `resolveCliModel`.
 */
export function resolveModelSlug(slug: string): string | undefined {
  return resolveCliModel(slug);
}

const MAX_FALLBACK_DEPTH = 10;

/** outcome of `resolveModelWithWarnings`. */
export interface ModelResolution {
  /** the slug that was asked for */
  requested: string;
  /** the terminal (non-fallback) alias the run will use */
  alias: ModelAlias;
  /** one line per TEMPORARY redirect on the way, for the host to log. empty for a direct hit or a plain deprecation. */
  warnings: string[];
}

function walkFallbacks(slug: string): { alias: ModelAlias; hops: ModelAlias[] } | undefined {
  let current = slug;
  const visited = new Set<string>();
  const hops: ModelAlias[] = [];
  for (let i = 0; i < MAX_FALLBACK_DEPTH; i++) {
    if (visited.has(current)) return undefined;
    visited.add(current);
    const alias = modelAliases.find((a) => a.slug === current);
    if (!alias) return undefined;
    if (!alias.fallback) return { alias, hops };
    hops.push(alias);
    current = alias.fallback;
  }
  return undefined;
}

/**
 * walk the fallback chain to the terminal (non-deprecated) alias.
 * returns undefined if the chain is broken, exhausted, or cyclic.
 *
 * use this in UI display sites (dropdown trigger labels, PR-comment footers,
 * etc.) so a deprecated stored slug renders as the model the user actually
 * runs against — not the historical name. selectable lists should still hide
 * deprecated and internal-only aliases by filtering on `!a.fallback && !a.hidden`.
 */
export function resolveDisplayAlias(slug: string): ModelAlias | undefined {
  return walkFallbacks(slug)?.alias;
}

/**
 * like `resolveDisplayAlias`, plus a warning for every TEMPORARY redirect on
 * the way (`fallbackKind === "temporary"`). a retired alias resolving to its
 * replacement is expected and stays silent; a live alias the operator selected
 * running as a different model is not, so the host should log `warnings` where
 * the operator will see them (the run log, the PR footer).
 */
export function resolveModelWithWarnings(slug: string): ModelResolution | undefined {
  const walked = walkFallbacks(slug);
  if (!walked) return undefined;
  const warnings = walked.hops
    .filter((hop) => hop.fallbackKind === "temporary")
    .map(
      (hop) =>
        `model "${hop.slug}" is temporarily redirected to "${hop.fallback}" (review by ${hop.fallbackReviewBy}); this run uses ${walked.alias.displayName} (${walked.alias.resolve}), not the model you selected`,
    );
  return { requested: slug, alias: walked.alias, warnings };
}

/**
 * resolve a model slug to the CLI-ready model string, following the fallback
 * chain when a model is deprecated. returns the first non-deprecated resolve
 * target, or undefined if the chain is exhausted or broken.
 */
export function resolveCliModel(slug: string): string | undefined {
  return resolveDisplayAlias(slug)?.resolve;
}

/**
 * resolve a model slug to the OpenRouter-ready model string, following the
 * fallback chain when a model is deprecated. returns undefined if the chain
 * is exhausted/broken or the terminal alias has no openrouter equivalent
 * (e.g. free opencode models).
 */
export function resolveOpenRouterModel(slug: string): string | undefined {
  return resolveDisplayAlias(slug)?.openRouterResolve;
}

// ── bedrock routing ────────────────────────────────────────────────────────────

/** env var that supplies the Bedrock model ID for the `bedrock/byok` slug. */
export const BEDROCK_MODEL_ID_ENV = "BEDROCK_MODEL_ID";

/** env var that supplies the Vertex AI model ID for the `vertex/byok` slug. */
export const VERTEX_MODEL_ID_ENV = "VERTEX_MODEL_ID";

/** env var that supplies the model ID for the `openai-compatible/byok` slug. */
export const OPENAI_COMPATIBLE_MODEL_ID_ENV = "OPENAI_COMPATIBLE_MODEL_ID";

/**
 * the Bedrock model ID passed to claude-code or opencode is whatever the
 * user set in `BEDROCK_MODEL_ID` — Infraweaver never resolves or upgrades it.
 * we route by checking whether the ID names an Anthropic model: claude-code
 * handles Anthropic-on-Bedrock natively (with `CLAUDE_CODE_USE_BEDROCK=1`),
 * everything else goes through opencode's `amazon-bedrock` provider.
 *
 * AWS Bedrock IDs come in two shapes:
 *   - dotted foundation IDs: `eu.anthropic.claude-opus-4-7`,
 *     `anthropic.claude-haiku-4-5-20251001-v1:0`, `amazon.nova-pro-v1:0`,
 *     `meta.llama4-scout-17b-instruct-v1:0`. AWS-published, lowercase, the
 *     foundation provider always appears as a discrete dot-segment.
 *   - inference-profile ARNs: `arn:aws:bedrock:eu-west-2:<acct>:application-inference-profile/<user-name>`.
 *     `<user-name>` is operator-chosen, so a naive substring check is fragile
 *     in both directions (Anthropic profile named without "anthropic" → routes
 *     to opencode and misses CLAUDE_CODE_USE_BEDROCK; non-Anthropic profile
 *     whose name happens to contain "anthropic" → routes to claude-code).
 *
 * we anchor on a discrete dot-segment match (case-insensitive). this catches
 * every published foundation ID and is conservative for ARN-form IDs: ARN
 * names that don't include "anthropic" as their own dot-segment route to
 * opencode by default. operators using ARN-form IDs whose backing model is
 * Anthropic should set `INFRAWEAVER_AGENT=claude` to force the right route, or
 * include the foundation segment in the profile name.
 */
export function isBedrockAnthropicId(bedrockModelId: string): boolean {
  // split on `.`, `/`, and `:` so the check works for both dotted foundation
  // IDs (anthropic.* / eu.anthropic.* / apac.anthropic.* — geo-agnostic, so EU
  // inference profiles route correctly) and ARN-form IDs (where the relevant
  // foundation segment sits between `/` and `.` inside the resource name).
  return bedrockModelId.toLowerCase().split(/[./:]/).includes("anthropic");
}

/**
 * Vertex Anthropic model IDs start with the Claude family name, e.g.
 * `claude-opus-4-1@20250805`. the same model is also written as a resource
 * path (`publishers/anthropic/models/claude-opus-4-1@20250805`, optionally under
 * `projects/…/locations/…/`). partner-model resource paths can contain the
 * substring "anthropic" elsewhere, so the Bedrock segment check does not
 * transfer — anchor on the model ID, which is the last path segment.
 */
export function isVertexAnthropicId(vertexModelId: string): boolean {
  const modelId = vertexModelId.trim().split("/").pop() ?? "";
  return /^claude-/i.test(modelId);
}
