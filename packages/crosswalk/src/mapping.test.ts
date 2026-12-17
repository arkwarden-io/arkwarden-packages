import { CONTROL_IDS } from "@arkwarden/report-contract/controls";
import { describe, expect, it } from "vitest";
import { canEmbedControlText, FRAMEWORKS } from "./frameworks.ts";
import {
  CROSSWALK_TABLES,
  cyberEssentialsScore,
  hubControlsForThemes,
  mapConcernToControls,
  packControlsForConcern,
  packControlsForThemes,
  THEME_TO_NIST,
} from "./mapping.ts";
import { CROSSWALK_THEMES } from "./themes.ts";

/** One finding per theme, so a sweep over them reaches every control the mapping can cite. */
function allThemeFindings() {
  const evidences = [
    "bucket is unencrypted at rest",
    "listener does not enforce tls",
    "storage is open to the internet",
    "iam policy uses a wildcard action",
    "no access log or cloudtrail configured",
    "no backup or snapshot retention",
    "hardcoded secret in template",
    "security group allows unrestricted egress",
    "console access without mfa",
    "deprecated end-of-life runtime",
    "privileged container with host network",
    "resource is not tagged with required tags",
  ];
  return evidences.map((evidence, i) => ({ rule_id: `r${i}`, evidence }));
}

describe("mapConcernToControls", () => {
  it("pins a theme-locked rule to its own theme, whatever words its evidence uses", () => {
    // "`logging` is deprecated" says where an argument now lives, with the logging
    // still configured; matched on prose it would cite a failed audit-logging control.
    for (const argument of [
      "logging",
      "policy",
      "versioning",
      "server_side_encryption_configuration",
    ]) {
      const { themes } = mapConcernToControls({
        rule_id: "arkwarden:deprecated-s3-bucket-argument",
        evidence: `aws_s3_bucket.data: \`${argument}\` is marked deprecated by the INSTALLED AWS provider`,
      });
      expect(themes, argument).toEqual(["patch-currency"]);
    }
  });

  it("leaves an unlocked rule matching on prose", () => {
    const { themes } = mapConcernToControls({
      rule_id: "trivy:AVD-AWS-0089",
      evidence: "S3 bucket has logging disabled",
    });
    expect(themes).toContain("logging-audit");
  });

  it("maps an encryption finding to encryption controls", () => {
    const { themes, controls } = mapConcernToControls({
      rule_id: "trivy:AVD-AWS-0088",
      evidence: "S3 bucket does not have server-side encryption enabled",
    });
    expect(themes).toContain("encryption-at-rest");
    expect(controls.some((c) => c.framework === "CIS Controls v8")).toBe(true);
    expect(controls.some((c) => c.framework === "NHS DSPT")).toBe(true);
  });

  it("dedupes identical control refs across matched themes", () => {
    const { controls } = mapConcernToControls({
      rule_id: "x",
      evidence: "public endpoint without TLS",
    });
    const keys = controls.map((c) => `${c.framework}|${c.control}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("returns nothing for an unmappable finding rather than forcing one", () => {
    expect(
      mapConcernToControls({
        rule_id: "terraform-fmt:format",
        evidence: "file is not canonically formatted",
      }),
    ).toEqual({ themes: [], controls: [] });
  });

  it("maps a style finding to nothing, even when its evidence quotes exposure", () => {
    const literal = {
      rule_id: "arkwarden:repeated-literal",
      evidence: 'the literal `"0.0.0.0/0"` is written 21 times in the repository root',
    };
    expect(mapConcernToControls({ ...literal, category: "style" })).toEqual({
      themes: [],
      controls: [],
    });
    expect(mapConcernToControls({ ...literal, category: "security" }).themes).not.toEqual([]);
  });

  it("does not false-match 'tag' inside unrelated words", () => {
    const { themes } = mapConcernToControls({
      rule_id: "x",
      evidence: "the staging environment bucket is misconfigured",
    });
    expect(themes).not.toContain("resource-governance");
  });

  it("keeps a Dockerfile root finding off the AWS root-user MFA theme", () => {
    const { themes } = mapConcernToControls({
      rule_id: "trivy:DS002",
      evidence: "the last USER is root — the container will run as root",
    });
    expect(themes).toContain("container-hardening");
    expect(themes).not.toContain("mfa-strong-auth");
  });

  it("rides the hub from a theme to 800-53 and CSF 2.0", () => {
    const { controls } = mapConcernToControls({
      rule_id: "trivy:AVD-AWS-0088",
      evidence: "S3 bucket does not have server-side encryption enabled",
    });
    const nist = controls.filter((c) => c.framework === "NIST SP 800-53");
    expect(nist.map((c) => c.control)).toEqual(
      expect.arrayContaining(["SC-28", "SC-28(1)", "SC-12", "SC-13"]),
    );
    expect(nist.find((c) => c.control === "SC-28")?.title).toBe(
      "Protection of Information at Rest",
    );
    const csf = controls.filter((c) => c.framework === "NIST CSF 2.0");
    expect(csf.map((c) => c.control)).toContain("PR.DS-01");
  });
});

describe("packControlsForConcern", () => {
  it("maps an encryption finding to the pack's encryption control ids", () => {
    const ids = packControlsForConcern({
      rule_id: "trivy:AVD-AWS-0088",
      evidence: "S3 bucket does not have server-side encryption enabled",
    });
    expect(ids).toEqual(expect.arrayContaining(["A2.1", "A.8.24", "P2", "SC-28", "PR.DS-01"]));
    // control display names never stand in for ids
    expect(ids).not.toContain("Secure Configuration");
  });

  it("maps a public-ingress finding to the boundary control ids", () => {
    const ids = packControlsForConcern({
      rule_id: "checkov:CKV_AWS_260",
      evidence: "Security group allows ingress from 0.0.0.0/0 to port 22",
    });
    expect(ids).toEqual(expect.arrayContaining(["A1.1", "A1.2", "A.8.20", "P5"]));
  });

  it("gives patch-currency its hub ids and nothing else", () => {
    expect(packControlsForConcern({ rule_id: "x", evidence: "deprecated runtime" })).toEqual([
      "B4.d",
      "CIR-6.6",
      "PR.PS-02",
      "RTS-10(4)",
      "SA-22",
      "SI-2",
    ]);
  });

  it("is empty for an unmapped finding, and sorted and deduped otherwise", () => {
    expect(packControlsForConcern({ rule_id: "fmt", evidence: "not formatted" })).toEqual([]);
    const ids = packControlsForConcern({ rule_id: "x", evidence: "encryption kms at rest" });
    expect(ids).toEqual([...ids].sort());
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("the mapping's tables", () => {
  it("anchors every reviewed theme to well-formed 800-53 ids, and no other theme", () => {
    expect(Object.keys(THEME_TO_NIST).sort()).toEqual([...CROSSWALK_THEMES].sort());
    for (const [theme, ids] of Object.entries(THEME_TO_NIST)) {
      expect(ids.length, theme).toBeGreaterThan(0);
      for (const id of ids) expect(id).toMatch(/^[A-Z]{2}-\d+(\(\d+\))?$/);
    }
  });

  it("emits exactly the control ids the report contract carries", () => {
    // Per theme, since the function unions its input: a whole-set call would hide
    // a theme whose ids another theme also emits.
    const emitted = new Set(CROSSWALK_THEMES.flatMap((t) => packControlsForThemes([t])));
    expect([...emitted].sort()).toEqual([...CONTROL_IDS].sort());
  });

  it("never mints one hub id in two layers", () => {
    const owner = new Map<string, string>();
    for (const ref of hubControlsForThemes([...CROSSWALK_THEMES])) {
      expect(owner.get(ref.control) ?? ref.framework, ref.control).toBe(ref.framework);
      owner.set(ref.control, ref.framework);
    }
    expect(owner.size).toBeGreaterThan(30);
  });

  it("names only frameworks the registry carries, and keeps ids-only titles short", () => {
    const byName = new Map(FRAMEWORKS.map((f) => [f.name, f]));
    const fired = new Set<string>();
    for (const finding of allThemeFindings()) {
      const { themes, controls } = mapConcernToControls(finding);
      for (const t of themes) fired.add(t);
      for (const c of controls) {
        const framework = byName.get(c.framework);
        expect(framework, c.framework).toBeDefined();
        if (framework && !canEmbedControlText(framework.licence)) {
          expect(c.title.length, `${c.framework} ${c.control}`).toBeLessThan(90);
        }
      }
    }
    expect(fired.size, "the sweep must fire every prose-matched theme").toBe(12);
  });

  it("exposes the tables the functions read, so a consumer can pin them", () => {
    expect(CROSSWALK_TABLES.themeToNist).toBe(THEME_TO_NIST);
    expect(Object.keys(CROSSWALK_TABLES.themeToPackControls).sort()).toEqual(
      [...CROSSWALK_THEMES].sort(),
    );
    expect(CROSSWALK_TABLES.crosswalk.map((rule) => rule.theme).sort()).toEqual(
      [...CROSSWALK_THEMES].sort(),
    );
    for (const [ruleId, theme] of Object.entries(CROSSWALK_TABLES.themeLocked)) {
      expect(mapConcernToControls({ rule_id: ruleId, evidence: "" }).themes, ruleId).toEqual([
        theme,
      ]);
    }
  });
});

describe("cyberEssentialsScore", () => {
  const encryption = {
    rule_id: "trivy:AVD-AWS-0088",
    evidence: "S3 bucket does not have server-side encryption enabled",
    severity: "high" as const,
    suppressed: false,
  };

  it("is 100 with no findings", () => expect(cyberEssentialsScore([])).toBe(100));

  it("deducts a severity-weighted penalty for an open CE-mapped finding", () => {
    expect(cyberEssentialsScore([encryption])).toBe(88);
    expect(cyberEssentialsScore([{ ...encryption, severity: "critical" }])).toBe(75);
  });

  it("ignores a finding that maps to no Cyber Essentials control", () => {
    const naming = {
      ...encryption,
      rule_id: "tflint:terraform_naming_convention",
      category: "style",
      evidence: "Resource name should be snake_case",
    };
    expect(cyberEssentialsScore([naming])).toBe(100);
  });

  it("does not count a suppressed finding", () => {
    expect(cyberEssentialsScore([{ ...encryption, severity: "critical", suppressed: true }])).toBe(
      100,
    );
  });

  it("never drops below 0", () => {
    expect(cyberEssentialsScore(Array(10).fill({ ...encryption, severity: "critical" }))).toBe(0);
  });
});
