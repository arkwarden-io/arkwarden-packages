import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Every module of every package is a public subpath (`"./*"` exports), so its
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

const modules = readdirSync(packagesDir)
  .sort()
  .flatMap((pkg) =>
    readdirSync(fileURLToPath(new URL(`${pkg}/src/`, packagesDir)))
      .filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts"))
      .sort()
      .map((file) => `@infraweaver-io/${pkg}/${file.slice(0, -".ts".length)}`),
  );

describe("published export surface", () => {
  it.each(modules)("%s", async (specifier) => {
    const mod = (await import(specifier)) as Record<string, unknown>;
    expect(Object.keys(mod).sort()).toMatchSnapshot();
  });
});

// `exports` carries the `@infraweaver-io/source` condition (→ `src/`) for
// in-repo development; `src/` is not published, so `publishConfig.exports`
// replaces the map at pack time with the same one minus that condition. The two
// maps are hand-written twice, so pin that they differ in nothing else.
const SOURCE_CONDITION = "@infraweaver-io/source";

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
