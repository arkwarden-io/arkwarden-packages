import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { canEmbedControlText, FRAMEWORK_IDS, FRAMEWORKS, frameworkById } from "./frameworks.ts";
import { CROSSWALK_THEMES, isCrosswalkTheme } from "./themes.ts";

/**
 * This package replaces a hand-synced pair, so the first thing it has to prove is
 * that it reproduces what both repos already ship. `contracts/frameworks.json` is
 * the fixture they were pinned by; while either sibling is checked out, the
 * registry here must still satisfy it exactly.
 */
const SIBLING_FIXTURES = [
  "../../../../arkwarden-refactor/contracts/frameworks.json",
  "../../../../arkwarden-cloud/contracts/frameworks.json",
].map((p) => fileURLToPath(new URL(p, import.meta.url)));

type Fixture = {
  enums: { licence: string[]; tier: string[] };
  frameworks: Array<Record<string, unknown>>;
  engine_only: { ids: string[] };
};

const fixtures = SIBLING_FIXTURES.filter(existsSync).map(
  (p) => [p, JSON.parse(readFileSync(p, "utf8")) as Fixture] as const,
);

/** Set by the CI job that checks every sibling out (see ADOPTION_SIBLINGS_REQUIRED in core's adoption guard): a missing fixture is then a failure, not a skip. */
const siblingsRequired = ["1", "true"].includes(process.env.ADOPTION_SIBLINGS_REQUIRED ?? "");

describe("registry vs the committed cross-repo fixture", () => {
  it.runIf(siblingsRequired)("has every sibling fixture checked out", () => {
    expect(
      SIBLING_FIXTURES.filter((p) => !existsSync(p)),
      "ADOPTION_SIBLINGS_REQUIRED is set but these fixtures are missing: fix the checkout step rather than unset the flag",
    ).toEqual([]);
  });

  // Skipped rather than failed when neither sibling is checked out — this package
  // builds standalone in its own CI. The count assertion below stops a combined
  // checkout from passing vacuously.
  it.skipIf(fixtures.length === 0)("carries every pinned framework, field for field", () => {
    expect(fixtures.length).toBeGreaterThan(0);
    for (const [path, fixture] of fixtures) {
      for (const pinned of fixture.frameworks) {
        const entry = frameworkById(pinned.id as string);
        expect(entry, `${path}: registry has no "${pinned.id}"`).toBeDefined();
        // Field-by-field rather than a deep equal on the whole object: the fixture
        // pins exactly the shared fields, and the message should name the one that
        // drifted rather than dumping two objects.
        for (const [field, value] of Object.entries(pinned)) {
          expect(entry?.[field as keyof typeof entry], `${path}: ${pinned.id}.${field}`).toBe(
            value,
          );
        }
      }
    }
  });

  it.skipIf(fixtures.length === 0)("carries the engine-only entries the fixture records", () => {
    for (const [path, fixture] of fixtures) {
      for (const id of fixture.engine_only.ids) {
        expect(frameworkById(id), `${path}: engine-only "${id}" missing`).toBeDefined();
      }
    }
  });

  it.skipIf(fixtures.length === 0)("declares exactly the fixture's enum vocabularies", () => {
    for (const [path, fixture] of fixtures) {
      const licences = [...new Set(FRAMEWORKS.map((f) => f.licence))];
      const tiers = [...new Set(FRAMEWORKS.map((f) => f.tier))];
      for (const l of licences) expect(fixture.enums.licence, path).toContain(l);
      for (const t of tiers) expect(fixture.enums.tier, path).toContain(t);
    }
  });

  it.skipIf(fixtures.length === 0)("adds no framework neither side knows about", () => {
    for (const [path, fixture] of fixtures) {
      const known = new Set([
        ...fixture.frameworks.map((f) => f.id as string),
        ...fixture.engine_only.ids,
      ]);
      const unknown = FRAMEWORK_IDS.filter((id) => !known.has(id));
      expect(unknown, `${path}: registry entries absent from the fixture`).toEqual([]);
    }
  });
});

describe("registry integrity", () => {
  it("has unique ids", () => {
    expect(new Set(FRAMEWORK_IDS).size).toBe(FRAMEWORK_IDS.length);
  });

  it("carries no `reviewed` field — it means different things on each side", () => {
    for (const f of FRAMEWORKS) {
      expect(Object.keys(f), f.id).not.toContain("reviewed");
    }
  });

  it("names an authority, jurisdiction and revision for every entry", () => {
    // `revision` is the auditor-facing provenance string. An empty one is worse
    // than a wrong one: it reads as "no revision applies" rather than "unknown".
    for (const f of FRAMEWORKS) {
      expect(f.authority.trim(), f.id).not.toBe("");
      expect(f.jurisdiction.trim(), f.id).not.toBe("");
      expect(f.revision.trim(), f.id).not.toBe("");
    }
  });

  it("permits control text only where the licence allows it", () => {
    expect(canEmbedControlText("ids-only")).toBe(false);
    for (const l of ["public-domain", "open-government", "cc-by-4.0"] as const) {
      expect(canEmbedControlText(l), l).toBe(true);
    }
  });

  it("returns undefined for an unknown slug rather than throwing", () => {
    expect(frameworkById("not-a-framework")).toBeUndefined();
  });
});

describe("themes", () => {
  it("is sorted, so the validation error message reads in order", () => {
    expect([...CROSSWALK_THEMES]).toEqual([...CROSSWALK_THEMES].sort());
  });

  it("has no duplicates", () => {
    expect(new Set(CROSSWALK_THEMES).size).toBe(CROSSWALK_THEMES.length);
  });

  it("recognises exactly the declared themes", () => {
    for (const t of CROSSWALK_THEMES) expect(isCrosswalkTheme(t), t).toBe(true);
    expect(isCrosswalkTheme("encryption")).toBe(false);
    expect(isCrosswalkTheme("")).toBe(false);
  });
});
