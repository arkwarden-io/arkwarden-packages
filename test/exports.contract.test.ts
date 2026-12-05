import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Every module listed in a package's `exports` is a public subpath, so its
// runtime export names ARE the published API. A removed or renamed export breaks
// a consumer on its next bump, and a consumer pinned with `^` takes that bump
// from a PATCH release — that has happened (`setSignalHandler` left
// `sandbox/subprocess` in a patch). Snapshotting the names makes every change to
// the surface a reviewed diff: update with `pnpm test:run -u`, and if a name
// disappeared, the release needs a breaking-change commit, not a `fix:`.
//
// Type-only exports have no runtime name, so they are not covered here; attw in
// `pnpm check:packages` covers that the declarations resolve.

const packagesDir = new URL("../packages/", import.meta.url);

/**
 * The modules in `src/` that are deliberately NOT in `exports`, and why. Anything else in
 * `src/` that is not exported fails the test below: a new module is public only when it
 * is listed in the manifest, and private only when it is named here.
 */
const INTERNAL_MODULES: Record<string, Record<string, string>> = {
  models: {
    monotonicQuota: "the accumulator costQuota and tokenQuota are built on; not a public surface",
  },
  sandbox: {
    pathMatch: "shared by glob, pathSafety and the embedded write gate; no consumer imports it",
  },
};

function sourceModules(pkg: string): string[] {
  return readdirSync(fileURLToPath(new URL(`${pkg}/src/`, packagesDir)))
    .filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts"))
    .map((file) => file.slice(0, -".ts".length))
    .sort();
}

function exportedModules(pkg: string): string[] {
  const manifest = JSON.parse(
    readFileSync(new URL(`${pkg}/package.json`, packagesDir), "utf8"),
  ) as { exports: Record<string, unknown> };
  return Object.keys(manifest.exports)
    .filter((subpath) => subpath !== "./package.json")
    .map((subpath) => subpath.slice("./".length))
    .sort();
}

const packages = readdirSync(packagesDir).sort();

const modules = packages.flatMap((pkg) =>
  exportedModules(pkg).map((name) => `@arkwarden/${pkg}/${name}`),
);

describe("published export surface", () => {
  it.each(modules)("%s", async (specifier) => {
    const mod = (await import(specifier)) as Record<string, unknown>;
    expect(Object.keys(mod).sort()).toMatchSnapshot();
  });

  it.each(packages)("%s exports every module in src/ except the ones named internal", (pkg) => {
    const exported = new Set(exportedModules(pkg));
    const internal = INTERNAL_MODULES[pkg] ?? {};
    const unaccounted = sourceModules(pkg).filter((m) => !exported.has(m) && !(m in internal));
    expect(unaccounted, "export it in package.json, or name it in INTERNAL_MODULES").toEqual([]);
    for (const name of Object.keys(internal)) {
      expect(exported.has(name), `${pkg}/${name} is named internal but exported`).toBe(false);
      expect(sourceModules(pkg), `${pkg}/${name} is named internal but does not exist`).toContain(
        name,
      );
    }
    for (const name of exported) {
      expect(sourceModules(pkg), `${pkg} exports ${name}, which has no source`).toContain(name);
    }
  });

  // the in-repo alias resolves any subpath to src/, so what a consumer can reach is the
  // manifest; a wildcard there would make every module public again
  it.each(packages)("%s names its public modules, with no wildcard export", (pkg) => {
    const manifest = JSON.parse(
      readFileSync(new URL(`${pkg}/package.json`, packagesDir), "utf8"),
    ) as { exports: Record<string, unknown>; publishConfig: { exports: Record<string, unknown> } };
    for (const map of [manifest.exports, manifest.publishConfig.exports]) {
      expect(Object.keys(map).filter((subpath) => subpath.includes("*"))).toEqual([]);
    }
  });
});

// `exports` carries the `@arkwarden/source` condition (→ `src/`) for
// in-repo development; `src/` is not published, so `publishConfig.exports`
// replaces the map at pack time with the same one minus that condition. The two
// maps are hand-written twice, so pin that they differ in nothing else.
const SOURCE_CONDITION = "@arkwarden/source";

type ExportsMap = Record<string, string | Record<string, string>>;
type Manifest = { exports: ExportsMap; publishConfig?: { exports?: ExportsMap } };

function withoutSourceCondition(map: ExportsMap): ExportsMap {
  return Object.fromEntries(
    Object.entries(map).map(([subpath, target]) => {
      if (typeof target === "string") return [subpath, target];
      const { [SOURCE_CONDITION]: _source, ...rest } = target;
      return [subpath, rest];
    }),
  );
}

describe("published exports map", () => {
  const manifests = readdirSync(packagesDir)
    .sort()
    .map((pkg): [string, Manifest] => [
      pkg,
      JSON.parse(readFileSync(new URL(`${pkg}/package.json`, packagesDir), "utf8")) as Manifest,
    ]);

  it.each(manifests)("%s publishes its exports without the source condition", (_pkg, manifest) => {
    expect(manifest.publishConfig?.exports).toEqual(withoutSourceCondition(manifest.exports));
  });
});
