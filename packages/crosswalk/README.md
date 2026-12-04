# @arkwarden/crosswalk

The shared vocabulary for mapping infrastructure checks to compliance frameworks: a registry of frameworks with their licence status, and the closed set of themes a policy rule may cite.

## Install

```sh
npm install @arkwarden/crosswalk
```

Requires Node.js 24 or later. The package is ESM only, ships its own TypeScript declarations and has no runtime dependencies. It contains data and small lookup functions only.

## Entry points

There is no root import. Import each module by its subpath, for example `@arkwarden/crosswalk/themes`.

| Subpath | Provides |
| --- | --- |
| `@arkwarden/crosswalk/frameworks` | The framework registry: identifier, authority, jurisdiction, pinned revision, licence class and tier. |
| `@arkwarden/crosswalk/themes` | The reviewed set of crosswalk themes and a type guard for it. |

## Usage

Look up a framework and decide whether its text may be reproduced:

```ts
import { canEmbedControlText, frameworkById, FRAMEWORKS } from "@arkwarden/crosswalk/frameworks";

const nist = frameworkById("nist-800-53");
if (nist !== undefined) {
  console.log(nist.name, nist.revision, nist.licence); // NIST SP 800-53 rev 5 (5.2.0) public-domain
  console.log(canEmbedControlText(nist.licence)); // true
}

const idsOnly = FRAMEWORKS.filter((framework) => !canEmbedControlText(framework.licence));
console.log(idsOnly.map((framework) => framework.id));
```

Validate a theme that arrives as untrusted text:

```ts
import { CROSSWALK_THEMES, isCrosswalkTheme } from "@arkwarden/crosswalk/themes";

const input: string = "encryption-at-rest";
if (isCrosswalkTheme(input)) {
  console.log(`${input} is one of ${CROSSWALK_THEMES.length} reviewed themes`);
} else {
  console.error(`unknown theme, expected one of: ${CROSSWALK_THEMES.join(", ")}`);
}
```

## API reference

`frameworks`

- `FRAMEWORKS` is the ordered list of `FrameworkRegistryEntry` records.
- `FRAMEWORK_IDS` lists every identifier.
- `frameworkById(id)` returns the entry, or `undefined` for an identifier that is not in the registry.
- `canEmbedControlText(licence)` is true when the licence permits reproducing the framework's own control text.
- `FrameworkRegistryEntry` has `id`, `name`, `authority`, `jurisdiction`, `revision`, `licence`, `tier` and `hubAnchored`.
- `FrameworkLicence` is `"public-domain"`, `"open-government"`, `"cc-by-4.0"` or `"ids-only"`. `FrameworkTier` is `"starter"` or `"maintained"`.

`themes`

- `CROSSWALK_THEMES` is the sorted, read-only list of themes, including `encryption-at-rest`, `least-privilege`, `logging-audit` and `public-exposure`.
- `isCrosswalkTheme(value)` narrows a string to the theme type.

## Notes

- The registry holds identity and provenance, not control mappings. It tells you which frameworks exist, which revision a mapping was written against and what you may lawfully reproduce.
- For an `ids-only` framework, ship control identifiers and your own short titles, never the framework's text. `canEmbedControlText` encodes this.
- `revision` is provenance meant for an auditor. Treat two different values for the same framework as a defect.
- A rule cites a theme, and the control citations are derived from reviewed mappings. This stops a rule from claiming a mapping that was never assessed.
- The identifier `ncsc-caf` is the NCSC Cloud Security Principles and is kept for compatibility. The Cyber Assessment Framework is `ncsc-caf-v4`.
- The registry is data, so a minor release can add a framework or a theme. Code that must handle every value should iterate `FRAMEWORKS` or `CROSSWALK_THEMES` instead of hard-coding them.

## Versioning

This package follows semantic versioning. While the version is below 1.0.0, a minor release may contain breaking changes, so use a tilde range or an exact version if you need stability.

## Licence

AGPL-3.0-or-later. See [LICENSE](./LICENSE).
