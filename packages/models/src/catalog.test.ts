import { describe, expect, it } from "vitest";
import {
  DEFAULT_PROXY_MODEL,
  getModelEnvVars,
  getModelProvider,
  isBedrockAnthropicId,
  isVertexAnthropicId,
  modelAliases,
  parseModel,
  providers,
  resolveCliModel,
  resolveDisplayAlias,
  resolveModelSlug,
  resolveModelWithWarnings,
  resolveOpenRouterModel,
} from "./catalog.ts";

describe("parseModel", () => {
  it("parses provider/model format", () => {
    const result = parseModel("anthropic/claude-opus");
    expect(result).toEqual({ provider: "anthropic", model: "claude-opus" });
  });

  it("handles nested slashes (openrouter format)", () => {
    const result = parseModel("openrouter/anthropic/claude-opus-4.6");
    expect(result).toEqual({ provider: "openrouter", model: "anthropic/claude-opus-4.6" });
  });

  it("throws on invalid slug without slash", () => {
    expect(() => parseModel("invalid")).toThrow("invalid model slug");
  });
});

describe("getModelProvider", () => {
  it("extracts provider from slug", () => {
    expect(getModelProvider("anthropic/claude-opus")).toBe("anthropic");
    expect(getModelProvider("openai/gpt")).toBe("openai");
    expect(getModelProvider("google/gemini-pro")).toBe("google");
  });
});

describe("getModelEnvVars", () => {
  it("returns correct env vars for anthropic", () => {
    expect(getModelEnvVars("anthropic/claude-opus")).toEqual([
      "ANTHROPIC_API_KEY",
      "CLAUDE_CODE_OAUTH_TOKEN",
    ]);
  });

  it("returns correct env vars for google (multiple)", () => {
    const envVars = getModelEnvVars("google/gemini-pro");
    expect(envVars).toContain("GOOGLE_GENERATIVE_AI_API_KEY");
    expect(envVars).toContain("GEMINI_API_KEY");
  });

  it("returns empty array for unknown provider", () => {
    expect(getModelEnvVars("unknown/model")).toEqual([]);
  });

  it("returns empty env vars for free opencode models", () => {
    expect(getModelEnvVars("opencode/big-pickle")).toEqual([]);
    expect(getModelEnvVars("opencode/mimo-v2-pro-free")).toEqual([]);
    expect(getModelEnvVars("opencode/minimax-m2.5-free")).toEqual([]);
  });

  it("still requires OPENCODE_API_KEY for non-free opencode models", () => {
    expect(getModelEnvVars("opencode/claude-opus")).toEqual(["OPENCODE_API_KEY"]);
    expect(getModelEnvVars("opencode/minimax-m2.5")).toEqual(["OPENCODE_API_KEY"]);
    expect(getModelEnvVars("opencode/gpt-5-nano")).toEqual(["OPENCODE_API_KEY"]);
  });
});

describe("resolveModelSlug", () => {
  it("resolves known alias to concrete specifier", () => {
    const resolved = resolveModelSlug("anthropic/claude-opus");
    expect(resolved).toBe("anthropic/claude-opus-5-5");
  });

  it("resolves openai alias", () => {
    const resolved = resolveModelSlug("openai/gpt-sol");
    expect(resolved).toBe("openai/gpt-6-sol");
  });

  it("resolves a Vercel AI Gateway alias to the gateway's own nested id", () => {
    expect(resolveModelSlug("vercel/claude-opus")).toBe("vercel/anthropic/claude-opus-5.5");
    expect(getModelEnvVars("vercel/claude-opus")).toEqual(["AI_GATEWAY_API_KEY"]);
    // BYOK-only by design: no Router path may bill the wallet for gateway traffic.
    expect(resolveOpenRouterModel("vercel/claude-opus")).toBeUndefined();
  });

  it("follows the fallback chain, so a deprecated alias never yields a retired id", () => {
    expect(resolveModelSlug("openai/gpt")).toBe("openai/gpt-6-sol");
    expect(resolveModelSlug("opencode/claude-opus")).toBe("opencode/claude-sonnet-5-5");
  });

  it("returns undefined for unknown slug", () => {
    expect(resolveModelSlug("unknown/model")).toBeUndefined();
  });
});

describe("resolveCliModel", () => {
  it("returns same as resolveModelSlug (models.dev specifier)", () => {
    const slug = "anthropic/claude-opus";
    expect(resolveCliModel(slug)).toBe(resolveModelSlug(slug));
  });

  it("returns undefined for unknown slug", () => {
    expect(resolveCliModel("bogus/nope")).toBeUndefined();
  });

  // the aliases for models their vendors shut down are gone, not redirected: openai's
  // "-codex" snapshots (2026-07-23), deepseek's legacy names (2026-07-24) and xAI's
  // fast line (2026-05-15). Nothing here may bring one back without a vendor listing it.
  it.each([
    "openai/gpt-codex",
    "openai/gpt-codex-mini",
    "opencode/gpt-codex",
    "opencode/gpt-codex-mini",
    "openrouter/gpt-codex",
    "openrouter/gpt-codex-mini",
    "deepseek/deepseek-reasoner",
    "deepseek/deepseek-chat",
    "openrouter/deepseek-chat",
    "xai/grok-fast",
    "xai/grok-code-fast",
  ])("no longer knows the retired alias %s", (slug) => {
    expect(resolveCliModel(slug)).toBeUndefined();
    expect(resolveModelSlug(slug)).toBeUndefined();
    expect(resolveOpenRouterModel(slug)).toBeUndefined();
    expect(resolveDisplayAlias(slug)).toBeUndefined();
    expect(resolveModelWithWarnings(slug)).toBeUndefined();
    expect(modelAliases.some((a) => a.slug === slug)).toBe(false);
  });

  // the pre-5.6 tier slugs are what existing repos have STORED; they must keep
  // resolving, onto the renamed tier, on every route.
  it("folds the pre-5.6 gpt / gpt-mini / gpt-5.4 slugs forward onto Sol / Luna", () => {
    expect(resolveCliModel("openai/gpt")).toBe("openai/gpt-6-sol");
    expect(resolveCliModel("openai/gpt-mini")).toBe("openai/gpt-6-luna");
    expect(resolveCliModel("openai/gpt-5.4")).toBe("openai/gpt-6-sol");
    expect(resolveCliModel("opencode/gpt")).toBe("opencode/gpt-6-sol");
    expect(resolveCliModel("openrouter/gpt-mini")).toBe("openrouter/openai/gpt-6-luna");
  });

  it("keeps Zen's Opus on the Sonnet fallback until a run completes through it", () => {
    expect(resolveCliModel("opencode/claude-opus")).toBe("opencode/claude-sonnet-5-5");
  });

  // Zen no longer serves gemini-3.1-pro (the engine's catalogue check failed on
  // it); the alias points at the Gemini 4 line it lists instead.
  it("points Zen's Gemini Pro at a Gemini 4 id, not the retired 3.1 Pro", () => {
    expect(resolveCliModel("opencode/gemini-pro")).toBe("opencode/gemini-4-carbon");
  });

  // ids as the providers publish them: Anthropic's models overview and Google's model
  // pages name `claude-haiku-5-5` and `gemini-4-carbon`; OpenRouter and Vercel write the
  // Claude version with a dot.
  it.each([
    ["anthropic/claude-haiku", "anthropic/claude-haiku-5-5"],
    ["opencode/claude-haiku", "opencode/claude-haiku-5-5"],
    ["openrouter/claude-haiku", "openrouter/anthropic/claude-haiku-5.5"],
    ["vercel/claude-haiku", "vercel/anthropic/claude-haiku-5.5"],
    ["google/gemini-pro", "google/gemini-4-carbon"],
    ["opencode/gemini-pro", "opencode/gemini-4-carbon"],
    ["openrouter/gemini-pro", "openrouter/google/gemini-4-carbon"],
    ["vercel/gemini-pro", "vercel/google/gemini-4-carbon"],
  ])("resolves %s to %s", (slug, resolved) => {
    expect(resolveCliModel(slug)).toBe(resolved);
  });

  it("routes Haiku and Gemini Pro through OpenRouter to the current models", () => {
    expect(resolveOpenRouterModel("anthropic/claude-haiku")).toBe(
      "openrouter/anthropic/claude-haiku-5.5",
    );
    expect(resolveOpenRouterModel("google/gemini-pro")).toBe("openrouter/google/gemini-4-carbon");
  });

  it("names no retired Haiku or Gemini Pro id in any alias", () => {
    const ids = modelAliases.flatMap((a) => [a.resolve, a.openRouterResolve ?? ""]);
    expect(ids.filter((id) => /claude-haiku-4|gemini-3\.1-pro/.test(id))).toEqual([]);
  });

  it("walks fallback chain for hidden deprecated minimax-m2.5-free", () => {
    expect(resolveCliModel("opencode/minimax-m2.5-free")).toBe("opencode/big-pickle");
  });
});

describe("fallback kinds", () => {
  it("calls a plain fallback deprecated and a dated one temporary", () => {
    expect(modelAliases.find((a) => a.slug === "openai/gpt")?.fallbackKind).toBe("deprecated");
    const opus = modelAliases.find((a) => a.slug === "opencode/claude-opus");
    expect(opus?.fallbackKind).toBe("temporary");
    expect(opus?.fallbackReviewBy).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(
      modelAliases.find((a) => a.slug === "opencode/claude-sonnet")?.fallbackKind,
    ).toBeUndefined();
  });

  // Every redirect that is left is a decision, and this list is where it is recorded: a
  // renamed tier (gpt, gpt-mini, gpt-5.4 fold onto Sol / Luna), OpenAI's o3 and Moonshot's
  // K2 (each retired by the vendor's own listing), OpenRouter's o4-mini, the two free Zen
  // models, and Zen's Opus with its review date. A new entry, or a model
  // whose vendor retired it and that stays in the catalogue, has to be argued here.
  it("keeps only the redirects that were decided", () => {
    const redirected = modelAliases
      .filter((a) => a.fallback)
      .map((a) => a.slug)
      .sort();
    expect(redirected).toEqual([
      "moonshotai/kimi-k2",
      "openai/gpt",
      "openai/gpt-5.4",
      "openai/gpt-mini",
      "openai/o3",
      "opencode/claude-opus",
      "opencode/gpt",
      "opencode/gpt-5.4",
      "opencode/gpt-mini",
      "opencode/mimo-v2-pro-free",
      "opencode/minimax-m2.5-free",
      "openrouter/gpt",
      "openrouter/gpt-5.4",
      "openrouter/gpt-mini",
      "openrouter/o4-mini",
    ]);
  });

  it("only a fallback carries a kind or a review date", () => {
    for (const a of modelAliases) {
      if (a.fallback) {
        expect(a.fallbackKind, a.slug).toBeDefined();
      } else {
        expect(a.fallbackKind, a.slug).toBeUndefined();
        expect(a.fallbackReviewBy, a.slug).toBeUndefined();
      }
    }
  });

  // The Zen Opus redirect is a stopgap. This fails once its review date passes:
  // run opus through opencode, then drop the fallback if it completes, or renew
  // the date WITH the new evidence in the catalog comment.
  it("no temporary fallback is past its review date", () => {
    const now = new Date();
    const today = now.toISOString().slice(0, 10);
    // This goes red on the day after the date, whatever the pull request is about, so
    // the fortnight before it is a warning in the log rather than a surprise.
    const soon = new Date(now.getTime() + 14 * 86_400_000).toISOString().slice(0, 10);
    for (const a of modelAliases.filter((m) => m.fallbackKind === "temporary")) {
      if (today <= (a.fallbackReviewBy ?? "") && soon > (a.fallbackReviewBy ?? "")) {
        console.warn(
          `${a.slug} -> ${a.fallback} is due for review by ${a.fallbackReviewBy}; after that this test fails`,
        );
      }
      expect(
        today <= (a.fallbackReviewBy ?? ""),
        `${a.slug} -> ${a.fallback} was due for review by ${a.fallbackReviewBy}`,
      ).toBe(true);
    }
  });
});

describe("resolveModelWithWarnings", () => {
  it("warns when a live alias is temporarily redirected", () => {
    const r = resolveModelWithWarnings("opencode/claude-opus");
    expect(r?.alias.slug).toBe("opencode/claude-sonnet");
    expect(r?.requested).toBe("opencode/claude-opus");
    expect(r?.warnings).toHaveLength(1);
    expect(r?.warnings[0]).toContain(
      '"opencode/claude-opus" is temporarily redirected to "opencode/claude-sonnet"',
    );
    expect(r?.warnings[0]).toContain("opencode/claude-sonnet-5-5");
  });

  it("stays silent for a direct hit and for a plain deprecation", () => {
    expect(resolveModelWithWarnings("opencode/claude-sonnet")?.warnings).toEqual([]);
    const renamed = resolveModelWithWarnings("openai/gpt");
    expect(renamed?.alias.slug).toBe("openai/gpt-sol");
    expect(renamed?.warnings).toEqual([]);
  });

  it("returns undefined for an unknown slug", () => {
    expect(resolveModelWithWarnings("bogus/nope")).toBeUndefined();
  });
});

describe("retired models", () => {
  it("folds a stored o3 pin onto GPT Sol", () => {
    expect(resolveDisplayAlias("openai/o3")?.slug).toBe("openai/gpt-sol");
  });

  it("folds Moonshot's retired K2 onto K3, and gives K3 no K2 subagent to run on", () => {
    expect(resolveDisplayAlias("moonshotai/kimi-k2")?.slug).toBe("moonshotai/kimi-k3");
    expect(
      modelAliases.find((a) => a.slug === "moonshotai/kimi-k3")?.subagentModel,
    ).toBeUndefined();
  });

  it("keeps Zen's K2 (still served) as the K3 subagent there", () => {
    const k3 = modelAliases.find((a) => a.slug === "opencode/kimi-k3");
    expect(k3?.subagentModel).toBe("opencode/kimi-k2");
    expect(resolveDisplayAlias("opencode/kimi-k2")?.resolve).toBe("opencode/kimi-k3");
  });

  it("points Zen's and OpenRouter's K3 at K3.1 Pro", () => {
    const k3 = modelAliases.find((a) => a.slug === "opencode/kimi-k3");
    expect(k3?.resolve).toBe("opencode/kimi-k3.1-pro");
    expect(k3?.openRouterResolve).toBe("openrouter/moonshotai/kimi-k3.1-pro");
  });
});

describe("subagent downshift", () => {
  it("gives GPT Sol no subagent: 5.6 Terra costs more per output token than GPT-6 Sol", () => {
    const sol = modelAliases.filter((a) => a.slug.endsWith("/gpt-sol"));
    expect(sol.map((a) => a.slug).sort()).toEqual([
      "openai/gpt-sol",
      "opencode/gpt-sol",
      "openrouter/gpt-sol",
      "vercel/gpt-sol",
    ]);
    for (const a of sol) expect(a.subagentModel, a.slug).toBeUndefined();
  });
});

describe("resolveDisplayAlias", () => {
  it("returns the alias itself for a non-deprecated slug", () => {
    const alias = resolveDisplayAlias("anthropic/claude-opus");
    expect(alias?.slug).toBe("anthropic/claude-opus");
    expect(alias?.displayName).toBe("Claude Opus");
  });

  it("serves an explicit Claude Fable request with Fable, never Opus", () => {
    // access-gated, not deprecated: hidden keeps it out of auto-select and the
    // pickers, and nothing may swap the model a run was asked for.
    expect(resolveCliModel("anthropic/claude-fable")).toBe("anthropic/claude-fable-5-1");
    const alias = resolveDisplayAlias("anthropic/claude-fable");
    expect(alias).toMatchObject({ slug: "anthropic/claude-fable", hidden: true });
    expect(alias?.fallback).toBeUndefined();
    expect(alias?.preferred).toBe(false);
  });

  it("walks fallback chain to terminal alias for deprecated slug", () => {
    const alias = resolveDisplayAlias("openai/gpt");
    expect(alias?.slug).toBe("openai/gpt-sol");
    expect(alias?.displayName).toBe("GPT Sol");
  });

  it("returns undefined for unknown slug", () => {
    expect(resolveDisplayAlias("bogus/nope")).toBeUndefined();
  });
});

describe("DEFAULT_PROXY_MODEL", () => {
  it("tracks deepseek/deepseek-pro openRouterResolve", () => {
    expect(DEFAULT_PROXY_MODEL).toBe(resolveOpenRouterModel("deepseek/deepseek-pro"));
  });
});

describe("resolveOpenRouterModel", () => {
  it("returns the openrouter specifier for a non-deprecated alias", () => {
    expect(resolveOpenRouterModel("anthropic/claude-opus")).toBe(
      "openrouter/anthropic/claude-opus-5.5",
    );
  });

  it("walks the fallback chain for the tier slugs that were renamed", () => {
    expect(resolveOpenRouterModel("openai/gpt")).toBe("openrouter/openai/gpt-6-sol");
    expect(resolveOpenRouterModel("openai/gpt-mini")).toBe("openrouter/openai/gpt-6-luna");
  });

  // OpenRouter stopped listing o4-mini; the redirect to Luna is a decided one, so it stays.
  it("keeps the o4-mini redirect on OpenRouter", () => {
    expect(resolveOpenRouterModel("openrouter/o4-mini")).toBe("openrouter/openai/gpt-6-luna");
  });

  it("returns undefined for free opencode models with no openrouter equivalent", () => {
    expect(resolveOpenRouterModel("opencode/big-pickle")).toBeUndefined();
  });

  it("returns undefined for unknown slug", () => {
    expect(resolveOpenRouterModel("bogus/nope")).toBeUndefined();
  });
});

describe("modelAliases registry", () => {
  it("has at least one model per provider", () => {
    for (const providerKey of Object.keys(providers)) {
      const providerModels = modelAliases.filter((a) => a.provider === providerKey);
      expect(providerModels.length).toBeGreaterThan(0);
    }
  });

  it("has exactly one preferred model per provider", () => {
    for (const providerKey of Object.keys(providers)) {
      // routing-only providers (bedrock) deliberately have no preferred
      // model — the user picks the actual model via a per-run env var, so
      // there's no "preferred default" to surface to auto-select.
      const aliases = modelAliases.filter((a) => a.provider === providerKey);
      if (aliases.every((a) => a.routing)) continue;
      const preferred = aliases.filter((a) => a.preferred);
      expect(preferred.length, `${providerKey} should have exactly 1 preferred model`).toBe(1);
    }
  });

  it("all slugs follow provider/model format", () => {
    for (const alias of modelAliases) {
      expect(alias.slug).toContain("/");
      const parsed = parseModel(alias.slug);
      expect(parsed.provider).toBe(alias.provider);
    }
  });

  it("all resolve values follow provider/model format", () => {
    for (const alias of modelAliases) {
      // routing slugs use a sentinel `resolve` (e.g. "bedrock") that's never
      // passed to a CLI directly — the harness reads a separate env var to
      // get the real model ID. format check doesn't apply.
      if (alias.routing) continue;
      expect(alias.resolve).toContain("/");
    }
  });

  // an alias key must name the same model whichever route serves it; a newer
  // generation is only reached by naming it explicitly. compares the raw
  // `resolve` (not the fallback walk), since a route may be parked on a
  // fallback without changing what the alias means. version separators are
  // compared loosely: the gateways spell Opus 5.5 `claude-opus-5.5`, Anthropic
  // and Zen `claude-opus-5-5`.
  it.each([
    ["claude-opus", "claude-opus-5-5"],
    ["claude-sonnet", "claude-sonnet-5-5"],
    ["gpt-sol", "gpt-6-sol"],
    ["gpt-terra", "gpt-5.6-terra"],
    ["gpt-luna", "gpt-6-luna"],
  ])("%s resolves to %s on every route", (key, model) => {
    const routes = modelAliases.filter((a) => a.slug === `${a.provider}/${key}`);
    expect(routes.length).toBeGreaterThan(1);
    for (const alias of routes) {
      const loose = (id: string) => id.replaceAll(".", "-");
      expect(
        loose(alias.resolve).endsWith(`/${loose(model)}`),
        `${alias.slug} → ${alias.resolve}`,
      ).toBe(true);
    }
  });

  it("slugs are unique", () => {
    const slugs = modelAliases.map((a) => a.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
  });
});

describe("isBedrockAnthropicId", () => {
  it("matches geo-prefixed Anthropic foundation IDs", () => {
    expect(isBedrockAnthropicId("eu.anthropic.claude-opus-4-7")).toBe(true);
    expect(isBedrockAnthropicId("eu.anthropic.claude-sonnet-4-6")).toBe(true);
    expect(isBedrockAnthropicId("global.anthropic.claude-haiku-4-5-20251001-v1:0")).toBe(true);
  });

  it("matches in-region Anthropic foundation IDs", () => {
    expect(isBedrockAnthropicId("anthropic.claude-opus-4-7")).toBe(true);
  });

  it("rejects non-Anthropic foundation IDs", () => {
    expect(isBedrockAnthropicId("amazon.nova-pro-v1:0")).toBe(false);
    expect(isBedrockAnthropicId("eu.meta.llama4-scout-17b-instruct-v1:0")).toBe(false);
    expect(isBedrockAnthropicId("deepseek.v3.2")).toBe(false);
  });

  // regression: PR #720 review caught that a substring-only match was
  // fragile for inference-profile ARNs (which BEDROCK_MODEL_ID accepts per
  // the AWS docs). ARN names are user-chosen — both directions of the
  // heuristic could break depending on what name the operator picked.
  // We anchor on a discrete dot-segment match (case-insensitive) instead.
  it("ignores 'anthropic' substrings inside non-segment text", () => {
    // ARN whose user-chosen profile name happens to contain "anthropic" as
    // part of a longer word — would route to claude-code under naive
    // includes("anthropic") even though the backing model is unknown.
    expect(
      isBedrockAnthropicId(
        "arn:aws:bedrock:eu-west-2:123456789012:application-inference-profile/my-anthropicish-profile",
      ),
    ).toBe(false);
  });

  it("matches when 'anthropic' appears as its own dot-segment in ARN", () => {
    // ARN whose profile name embeds the foundation segment correctly —
    // operator chose to surface the backing model in the name.
    expect(
      isBedrockAnthropicId(
        "arn:aws:bedrock:eu-west-2:123456789012:application-inference-profile/anthropic.claude-opus-4-7",
      ),
    ).toBe(true);
  });

  it("is case-insensitive", () => {
    expect(isBedrockAnthropicId("US.ANTHROPIC.CLAUDE-OPUS-4-7")).toBe(true);
  });
});

describe("isVertexAnthropicId", () => {
  it("matches Claude Vertex IDs by anchored prefix", () => {
    expect(isVertexAnthropicId("claude-opus-4-1@20250805")).toBe(true);
  });

  it("rejects Gemini IDs", () => {
    expect(isVertexAnthropicId("gemini-2.5-pro")).toBe(false);
  });

  it("matches the resource-path form by its model segment", () => {
    expect(isVertexAnthropicId("publishers/anthropic/models/claude-opus-4-1@20250805")).toBe(true);
    expect(
      isVertexAnthropicId(
        "projects/p/locations/europe-west1/publishers/anthropic/models/claude-opus-4-1",
      ),
    ).toBe(true);
  });

  it("rejects a non-Claude model whose path mentions Anthropic", () => {
    expect(isVertexAnthropicId("publishers/google/models/gemini-2.5-pro")).toBe(false);
    expect(isVertexAnthropicId("anthropic/claude-lookalike/gemini-2.5-pro")).toBe(false);
    expect(isVertexAnthropicId("publishers/anthropic/models/")).toBe(false);
  });
});

describe("providers registry", () => {
  it("every provider has envVars", () => {
    for (const [key, config] of Object.entries(providers)) {
      expect(config.envVars.length, `${key} should have env vars`).toBeGreaterThan(0);
    }
  });

  it("every provider has a displayName", () => {
    for (const [key, config] of Object.entries(providers)) {
      expect(config.displayName, `${key} should have a displayName`).toBeTruthy();
    }
  });
});
