import semver from "semver";

/**
 * `devDependencies` is typed `unknown` rather than `Record<string, string>` so a
 * `package.json` imported with an import attribute — whose type is a specific
 * object shape with no index signature — is assignable without a cast at every
 * call site.
 */
type WithDevDependencies = { devDependencies?: unknown };

/**
 * The pinned version of a dev dependency, asserting that it IS pinned.
 *
 * The action's copy imported its own `package.json` directly. A shared package
 * cannot: it must read the CONSUMER's manifest, not its own. So the manifest is
 * an argument — the caller passes the object it already imported with
 * `import pkg from "#package.json" with { type: "json" }`.
 *
 * Throws when the entry is absent or is a range rather than an exact version:
 * the call sites that use this are provisioning a toolchain binary at that
 * version, and a range there means "whatever the registry felt like today".
 */
export function getDevDependencyVersion(manifest: WithDevDependencies, name: string): string {
  const deps = manifest.devDependencies as Record<string, string | undefined> | undefined;
  const version = deps?.[name];
  // the canonical form: `v1.2.3` and ` 1.2.3` are versions to semver, but not strings to hand on
  const valid = typeof version === "string" ? semver.valid(version) : null;
  if (valid === null) {
    throw new Error(`dev dependency "${name}" must be a pinned version, got "${version}"`);
  }
  return valid;
}
