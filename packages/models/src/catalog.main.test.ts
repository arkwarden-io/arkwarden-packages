import { describe, expect, it } from "vitest";
import { DEFAULT_PROXY_MODEL, modelAliases, resolveDisplayAlias } from "./catalog.ts";

// ── catalogue liveness ──────────────────────────────────────────────────────
//
// These tests fetch models.dev, openrouter.ai and OpenCode Zen to check that every
// alias in `catalog.ts` still names a live, non-deprecated upstream model. They run
// against THIS working tree's catalogue, so a wrong id is found in the pull request
// that introduces it, not after a consumer has bumped its range to the release.
//
// Upstream drift (a model ships, another is retired) fails them with no code change,
// so the default config excludes `*.main.test.ts` and they never run in an ordinary
// test run. `.github/workflows/catalog.yml` runs them daily, on a pull request that
// touches the catalogue, and on demand; locally: `pnpm test:catalog`.

type ModelsDevModel = {
  name: string;
  status?: string;
  cost?: { input?: number; output?: number };
};
type ModelsDevApi = Record<string, { name: string; models: Record<string, ModelsDevModel> }>;

async function getJson<T>(url: string): Promise<T> {
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return (await response.json()) as T;
}

const modelsDev = getJson<ModelsDevApi>("https://models.dev/api.json");
const openRouter = getJson<{ data: { id: string }[] }>("https://openrouter.ai/api/v1/models");
const zen = getJson<{ data: { id: string }[] }>("https://opencode.ai/zen/v1/models");

function parseResolve(resolve: string): { provider: string; modelId: string } {
  const idx = resolve.indexOf("/");
  return { provider: resolve.slice(0, idx), modelId: resolve.slice(idx + 1) };
}

function expectOnModelsDev(data: ModelsDevApi, resolve: string): void {
  const { provider, modelId } = parseResolve(resolve);
  const providerData = data[provider];
  expect(providerData, `provider "${provider}" not found on models.dev`).toBeDefined();
  expect(
    providerData?.models[modelId],
    `model "${modelId}" not found under ${provider} on models.dev`,
  ).toBeDefined();
}

describe("resolve ids on models.dev", async () => {
  const data = await modelsDev;

  for (const alias of modelAliases) {
    // Routing slugs (bedrock, byok) have no fixed `resolve`: the model id is read from
    // the environment at run time. An alias with a `fallback` is deprecated or
    // temporarily redirected, and its own target may be dead on purpose; the terminal of
    // the chain is checked below.
    if (alias.routing || alias.fallback) continue;

    it(`${alias.resolve} exists on models.dev`, () => {
      expectOnModelsDev(data, alias.resolve);
    });

    it(`${alias.resolve} is not deprecated`, () => {
      const { provider, modelId } = parseResolve(alias.resolve);
      const model = data[provider]?.models[modelId];
      if (!model) return; // the existence test above reports it
      expect(model.status, `${alias.resolve} is deprecated on models.dev`).not.toBe("deprecated");
    });
  }
});

describe("openRouterResolve ids", async () => {
  const data = await modelsDev;
  const openRouterIds = new Set((await openRouter).data.map((m) => m.id));
  const seen = new Set<string>();

  for (const alias of modelAliases) {
    const resolve = alias.openRouterResolve;
    // a deprecated alias (one with a `fallback`) keeps its retired OpenRouter id on purpose
    if (!resolve || alias.fallback || seen.has(resolve)) continue;
    seen.add(resolve);

    it(`${resolve} exists on models.dev`, () => {
      expectOnModelsDev(data, resolve);
    });

    // models.dev lists a rolling alias such as `~anthropic/claude-fable-latest`; the
    // OpenRouter API lists the id without the `openrouter/` prefix.
    const orModelId = resolve.slice("openrouter/".length);
    it(`${orModelId} exists on OpenRouter`, () => {
      expect(
        openRouterIds.has(orModelId),
        `model "${orModelId}" not found in the OpenRouter API (/api/v1/models)`,
      ).toBe(true);
    });
  }
});

describe("DEFAULT_PROXY_MODEL", async () => {
  const data = await modelsDev;

  it(`${DEFAULT_PROXY_MODEL} exists on models.dev`, () => {
    expectOnModelsDev(data, DEFAULT_PROXY_MODEL);
  });

  it(`${DEFAULT_PROXY_MODEL} is not deprecated on models.dev`, () => {
    const { provider, modelId } = parseResolve(DEFAULT_PROXY_MODEL);
    const model = data[provider]?.models[modelId];
    if (!model) return;
    expect(model.status, `${DEFAULT_PROXY_MODEL} is deprecated on models.dev`).not.toBe(
      "deprecated",
    );
  });
});

// The two conditions for "this opencode alias works for a user with no OPENCODE_API_KEY":
// Zen serves the model, and an `isFree` alias really costs nothing. Both are checked on
// the terminal of the fallback chain, because that is what runs.
describe("opencode Zen served list", async () => {
  const zenIds = new Set((await zen).data.map((m) => m.id));
  const seen = new Set<string>();

  for (const alias of modelAliases) {
    const terminal = resolveDisplayAlias(alias.slug);
    if (!terminal) continue;
    const { provider, modelId } = parseResolve(terminal.resolve);
    if (provider !== "opencode" || seen.has(terminal.resolve)) continue;
    seen.add(terminal.resolve);

    it(`${alias.slug} terminal resolve ${terminal.resolve} is served by Zen`, () => {
      expect(
        zenIds.has(modelId),
        `terminal resolve "${terminal.resolve}" for alias "${alias.slug}" is not in https://opencode.ai/zen/v1/models. Point a fallback at a Zen-served alias or remove the entry.`,
      ).toBe(true);
    });
  }
});

describe("isFree models.dev cost", async () => {
  const data = await modelsDev;
  const seen = new Set<string>();

  for (const alias of modelAliases.filter((a) => a.isFree)) {
    const terminal = resolveDisplayAlias(alias.slug);
    if (!terminal || seen.has(terminal.resolve)) continue;
    seen.add(terminal.resolve);
    const { provider, modelId } = parseResolve(terminal.resolve);

    it(`${alias.slug} terminal resolve ${terminal.resolve} has cost.input === 0`, () => {
      const model = data[provider]?.models[modelId];
      expect(model, `terminal resolve "${terminal.resolve}" missing on models.dev`).toBeDefined();
      expect(
        model?.cost?.input,
        `isFree alias "${alias.slug}" walks to "${terminal.resolve}" which reports cost.input=${model?.cost?.input} on models.dev. Repoint the fallback or drop \`isFree\``,
      ).toBe(0);
    });
  }
});
