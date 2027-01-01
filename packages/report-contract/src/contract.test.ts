import { describe, expect, it } from "vitest";
import {
  type CodeDatabase,
  type CodeFacts,
  type CodeModule,
  PROVIDER_SOURCE_PATTERN,
  type ReviewBlock,
  type ReviewFinding,
  type RunEngine,
  type RunProvider,
  reportWireContract,
  sanitizeCodeFacts,
  sanitizeRunProviders,
} from "./contract.ts";
import { CONTROL_IDS } from "./controls.ts";
import {
  ASSESSABILITIES,
  BACKUP_UNITS,
  CLOUDS,
  CONVENTION_VERDICTS,
  DATABASE_STATUSES,
  DATABASE_UNKNOWN_REASONS,
  IMPORT_OUTCOMES,
  MODEL_SOURCES,
  MODULE_KINDS,
  POSTURES,
  REVIEW_GATE_VERDICTS,
  RUN_MODES,
  RUNNER_KINDS,
  SEVERITIES,
  STANDARDS_BANDS,
} from "./enums.ts";
import { capWire, clipField, TRUNCATION_MARKER, WIRE_FIELD_LIMITS, WIRE_LIMITS } from "./limits.ts";
import { coerceAssessability, derivePosture, rollupVerdict } from "./posture.ts";

/**
 * The package is only worth anything if it reproduces what the two repos already
 * ship. These check that first, then the semantics the shared functions exist to
 * settle.
 */

describe("contract document", () => {
  it("names every enum, field group and limit the wire carries", () => {
    const doc = reportWireContract() as {
      enums: Record<string, string[]>;
      fields: Record<string, string[]>;
      limits: Record<string, unknown>;
    };
    expect(Object.keys(doc.enums)).toHaveLength(19);
    expect(Object.keys(doc.fields)).toHaveLength(21);
    // +1 for the embedded $comment.
    expect(Object.keys(doc.limits)).toHaveLength(Object.keys(WIRE_LIMITS).length + 1);
  });

  it("carries assessability on the finding — the field whose absence was a claim", () => {
    // It was computed and dropped, and the Cloud's `.default("fail")` turned the
    // omission into "code-verified violation" for every finding. Listing it here
    // is what makes a future drop fail rather than lie. Asserted through the
    // document, which is the only way a consumer can reach the field list.
    const { fields } = reportWireContract() as { fields: Record<string, string[]> };
    expect(fields.finding).toContain("assessability");
    expect(fields.finding).toContain("compliance");
  });

  it("carries a live-cloud finding's uid, resource id and Import outcome", () => {
    const { fields, enums, limits } = reportWireContract() as {
      fields: Record<string, string[]>;
      enums: Record<string, string[]>;
      limits: Record<string, number>;
    };
    expect(fields.finding).toEqual(
      expect.arrayContaining(["uid", "resource_uid", "import_outcome"]),
    );
    expect(enums.import_outcome).toEqual(["imported", "import_available", "not_applicable"]);
    expect(enums.import_outcome).toEqual([...IMPORT_OUTCOMES]);
    expect(limits.finding_uid).toBe(512);
    expect(limits.resource_uid).toBe(2048);
  });

  it("keeps a passing record as small as the fields it needs: the pass verdict and the ids", () => {
    // A live-cloud check that ran clean is reported as a finding whose `assessability` is `pass` and
    // that carries only its ids; every other finding field is optional. The Cloud closes the finding
    // with the same uid when it reads one.
    expect(ASSESSABILITIES).toContain("pass");
    const { fields } = reportWireContract() as { fields: Record<string, string[]> };
    expect(fields.finding).toEqual(
      expect.arrayContaining(["uid", "resource_uid", "concern_id", "rule_id"]),
    );
  });

  it("carries the standards report as an optional top-level group", () => {
    const { fields, enums } = reportWireContract() as {
      fields: Record<string, string[]>;
      enums: Record<string, string[]>;
    };
    expect(fields.report).toContain("standards_report");
    // Every group the standards report is built from is declared, so a renamed
    // key fails loudly on both sides instead of blanking a dashboard column.
    for (const group of [
      "standards_report",
      "standards_summary",
      "standards_convention",
      "standards_rule",
      "standards_location",
      "standards_conforming",
      "standards_inconclusive",
    ]) {
      expect(fields[group], group).toBeDefined();
    }
    expect(enums.convention_verdict).toEqual([...CONVENTION_VERDICTS]);
    expect(enums.standards_band).toEqual([...STANDARDS_BANDS]);
  });

  it("keeps a rule that did not run in a different shape from one that ran clean", () => {
    // A consumer that merges `conforming` and `inconclusive` turns "we never
    // looked" into "we looked and it was fine". The rows have different shapes
    // (only an inconclusive row carries a reason), so a merge cannot be silent.
    const { fields } = reportWireContract() as { fields: Record<string, string[]> };
    expect(fields.standards_conforming).toEqual(["rule", "title"]);
    expect(fields.standards_inconclusive).toContain("reason");
    expect(fields.standards_report).toEqual(
      expect.arrayContaining(["violations", "convention_departures", "conforming", "inconclusive"]),
    );
  });

  it("has a not-applicable convention verdict, distinct from followed", () => {
    // A dimension with nothing to observe is not a pass. Without this value a
    // report over a repo with no module calls could only say "followed".
    expect(CONVENTION_VERDICTS).toContain("not-applicable");
    expect(CONVENTION_VERDICTS).toContain("followed");
  });

  it("puts the summary's completeness flag on the wire", () => {
    // A report over a truncated walk is a floor, not a total, and a reader of the
    // summary alone must be able to tell.
    const { fields } = reportWireContract() as { fields: Record<string, string[]> };
    expect(fields.standards_summary).toEqual(expect.arrayContaining(["complete", "clean"]));
  });

  it("carries the engine block as an optional run sub-block, with the type's exact keys", () => {
    const { fields } = reportWireContract() as { fields: Record<string, string[]> };
    expect(fields.run).toContain("engine");
    const block: Required<RunEngine> = { name: "arkwarden-scan", version: "0.1.9" };
    expect([...(fields.engine ?? [])].sort()).toEqual(Object.keys(block).sort());
  });

  it("carries the Action version, harness, model source and provider, and runner on a run", () => {
    const { fields, enums, limits } = reportWireContract() as {
      fields: Record<string, string[]>;
      enums: Record<string, string[]>;
      limits: Record<string, number>;
    };
    expect(fields.run).toEqual(
      expect.arrayContaining([
        "action_version",
        "harness",
        "model_source",
        "model_provider",
        "runner_kind",
        "runner_os",
      ]),
    );
    expect(enums.model_source).toEqual(["managed", "own_key", "free_fallback"]);
    expect(enums.model_source).toEqual([...MODEL_SOURCES]);
    expect(enums.runner_kind).toEqual(["github-hosted", "self-hosted"]);
    expect(enums.runner_kind).toEqual([...RUNNER_KINDS]);
    expect(limits.run_action_version).toBe(40);
    expect(limits.run_harness).toBe(40);
    expect(limits.run_model_provider).toBe(40);
    expect(limits.run_runner_os).toBe(20);
  });

  it("caps each new run text field at its own limit and marks a clipped value", () => {
    for (const [field, cap] of [
      ["action_version", 40],
      ["harness", 40],
      ["model_provider", 40],
      ["runner_os", 20],
    ] as const) {
      expect(clipField("run", field, "x".repeat(cap))).toBe("x".repeat(cap));
      const clipped = clipField("run", field, "x".repeat(cap + 1));
      expect(clipped, field).toHaveLength(cap);
      expect(clipped.endsWith(TRUNCATION_MARKER), field).toBe(true);
    }
  });

  it("carries the providers list on a run, with the entry's exact keys and its caps", () => {
    const { fields, limits } = reportWireContract() as {
      fields: Record<string, string[]>;
      limits: Record<string, number>;
    };
    expect(fields.run).toContain("providers");
    const entry: Required<RunProvider> = {
      source: "registry.terraform.io/hashicorp/aws",
      version: "6.12.0",
    };
    expect([...(fields.provider ?? [])].sort()).toEqual(Object.keys(entry).sort());
    expect(limits.run_providers).toBe(50);
    expect(limits.provider_source).toBe(200);
    expect(limits.provider_version).toBe(64);
    expect(clipField("provider", "version", "v".repeat(65))).toHaveLength(64);
  });

  it("lets a run name the sources its findings may be missing, with a bound on the list", () => {
    const { fields, limits } = reportWireContract() as {
      fields: Record<string, string[]>;
      limits: Record<string, number>;
    };
    expect(fields.run).toContain("incomplete_sources");
    expect(limits.run_incomplete_sources).toBe(64);
    expect(limits.run_incomplete_source).toBe(64);
  });

  it("carries the review block as an optional run sub-block, with the type's exact keys", () => {
    const { fields, enums } = reportWireContract() as {
      fields: Record<string, string[]>;
      enums: Record<string, string[]>;
    };
    expect(fields.run).toContain("review");
    // A fully populated block: its keys are the type's keys, so a field added to
    // one and not the other fails here rather than blanking a PR page column.
    const block: Required<ReviewBlock> = {
      base_sha: "a",
      head_sha: "b",
      introduced: 1,
      resolved: 0,
      unchanged: 0,
      gate: "fail",
      comments_posted: 1,
      comments_withheld: 0,
      suggestions_proven: 0,
      suggestions_unproven: 0,
      review_url: "https://github.com/o/r/pull/1#pullrequestreview-1",
      introduced_findings: [],
    };
    expect(fields.review).toEqual(Object.keys(block));
    const finding: Required<ReviewFinding> = {
      rule_id: "trivy:AVD-AWS-0088",
      severity: "high",
      file: "main.tf",
      resource: "aws_s3_bucket.logs",
    };
    expect(fields.review_finding).toEqual(Object.keys(finding));
    expect(enums.review_gate).toEqual([...REVIEW_GATE_VERDICTS]);
  });

  it("names a gate that could not decide, and keeps an un-evaluated gate out of the verdict vocabulary", () => {
    // `inconclusive` is a verdict: the gate ran and could not decide. `null` on
    // the wire means the gate never ran. A value such as "skipped" in the enum
    // would invite a consumer to lump it with pass.
    expect(REVIEW_GATE_VERDICTS).toEqual(["pass", "fail", "inconclusive"]);
  });

  it("caps the introduced-findings list, not the counts", () => {
    expect(WIRE_LIMITS.review_findings).toBe(50);
    expect(WIRE_LIMITS.review_url).toBeGreaterThanOrEqual(WIRE_LIMITS.doc_url);
  });

  it("keeps control ids sorted and unique — both sides join on this list", () => {
    expect([...CONTROL_IDS]).toEqual([...new Set(CONTROL_IDS)].sort());
    expect(CONTROL_IDS.length).toBeGreaterThan(100);
  });
});

describe("enums", () => {
  it("orders severity worst-first", () => {
    expect(SEVERITIES[0]).toBe("critical");
    expect(SEVERITIES.at(-1)).toBe("info");
  });

  it("keeps run_mode ORDER, not just its membership", () => {
    // The Cloud's Postgres enum is ordered and the engine compares the sequence.
    expect(RUN_MODES[0]).toBe("remediate");
    expect(RUN_MODES).toEqual([...new Set(RUN_MODES)]);
  });

  it("appends the pull-request review mode rather than inserting it", () => {
    // Appended after the last mode the Postgres enum already carried, because the
    // enum only ever grows at its end.
    expect(RUN_MODES.at(-2)).toBe("resolveconflicts");
    expect(RUN_MODES.at(-1)).toBe("terraformcodereview");
  });
});

describe("derivePosture", () => {
  const f = (
    severity: (typeof SEVERITIES)[number],
    assessability: (typeof ASSESSABILITIES)[number],
    suppressed = false,
  ) => ({ severity, assessability, suppressed });

  it("returns clean for nothing at all", () => {
    expect(derivePosture([])).toBe("clean");
  });

  it("returns only postures the Cloud accepts", () => {
    const set = new Set<string>(POSTURES);
    for (const s of SEVERITIES) {
      for (const a of ASSESSABILITIES) {
        expect(set.has(derivePosture([f(s, a)]))).toBe(true);
      }
    }
  });

  it("escalates on a failing critical or high, not on medium and below", () => {
    expect(derivePosture([f("critical", "fail")])).toBe("action-required");
    expect(derivePosture([f("high", "fail")])).toBe("action-required");
    expect(derivePosture([f("medium", "fail")])).toBe("advisory");
    expect(derivePosture([f("info", "fail")])).toBe("advisory");
  });

  it("ignores a suppressed finding however severe", () => {
    expect(derivePosture([f("critical", "fail", true)])).toBe("clean");
  });

  it("refuses to call a not-code-verifiable finding action-required", () => {
    // The engine has explicitly declined to call this a proven violation.
    // Announcing action-required would assert what we just said code cannot
    // decide — the exact over-claim the five-status taxonomy exists to stop.
    expect(derivePosture([f("critical", "not-code-verifiable")])).toBe("clean");
    expect(derivePosture([f("critical", "inconclusive")])).toBe("clean");
    expect(derivePosture([f("critical", "pass")])).toBe("clean");
    expect(derivePosture([f("critical", "not-applicable")])).toBe("clean");
  });

  it("scores a mixed set on the failing findings alone", () => {
    expect(
      derivePosture([
        f("critical", "not-code-verifiable"),
        f("critical", "fail", true),
        f("low", "fail"),
      ]),
    ).toBe("advisory");
  });
});

describe("rollupVerdict", () => {
  it("takes the worst status present", () => {
    expect(rollupVerdict(["pass", "fail", "inconclusive"])).toBe("fail");
    expect(rollupVerdict(["pass", "inconclusive"])).toBe("inconclusive");
    expect(rollupVerdict(["pass", "not-applicable"])).toBe("not-applicable");
    expect(rollupVerdict(["pass", "pass"])).toBe("pass");
  });

  it("ranks both honesty statuses above pass", () => {
    // A control whose only evidence is "we could not check" must never render as
    // satisfied — that is the whole reason for five statuses instead of a boolean.
    expect(rollupVerdict(["pass", "not-code-verifiable"])).toBe("not-code-verifiable");
    expect(rollupVerdict(["pass", "inconclusive"])).toBe("inconclusive");
  });

  it("treats no evidence as inconclusive, never as a pass", () => {
    expect(rollupVerdict([])).toBe("inconclusive");
  });

  it("coerces an unrecognised status to inconclusive", () => {
    expect(coerceAssessability("advisory")).toBe("inconclusive");
    expect(coerceAssessability("")).toBe("inconclusive");
    expect(coerceAssessability("fail")).toBe("fail");
    expect(rollupVerdict(["pass", "something-new"])).toBe("inconclusive");
  });
});

describe("capWire", () => {
  it("returns a string that already fits untouched", () => {
    const fits = "x".repeat(WIRE_LIMITS.evidence);
    expect(capWire(fits, WIRE_LIMITS.evidence)).toBe(fits);
    expect(capWire("", 10)).toBe("");
  });

  it("marks a truncated string, so a clipped field cannot read as a whole one", () => {
    // The point of the marker. Without it nothing downstream can tell a finding
    // that fit from one that lost its tail — and an evidence string is read as
    // the complete account of what the scanner saw.
    const over = "x".repeat(WIRE_LIMITS.evidence + 500);
    const capped = capWire(over, WIRE_LIMITS.evidence);
    expect(capped.endsWith(TRUNCATION_MARKER)).toBe(true);
    expect(capped).not.toBe(over.slice(0, WIRE_LIMITS.evidence));
  });

  it("never returns more than the cap — the server rejects above it", () => {
    // An engine cap ABOVE the Cloud's does not clip one field, it fails the whole
    // snapshot, so overshooting by even the marker's width is not acceptable.
    for (const max of [3, 32, 256, WIRE_LIMITS.evidence]) {
      expect(capWire("y".repeat(max * 2), max).length).toBe(max);
    }
  });

  it("still marks at tiny caps, and clips bare only when there is no room at all", () => {
    // The marker is one code unit, so it fits everywhere except a zero cap.
    // Degenerate either way, but a shared helper must never return something
    // LONGER than the cap just to fit its own marker in.
    expect(capWire("abcdef", 2)).toBe(`a${TRUNCATION_MARKER}`);
    expect(capWire("abcdef", 1)).toBe(TRUNCATION_MARKER);
    expect(capWire("abcdef", 0)).toBe("");
  });
});

describe("capWire never leaves half a surrogate pair", () => {
  it("drops a pair the cut would split, and stays within the cap", () => {
    const text = `${"x".repeat(1998)}\u{1F600}tail`;
    const capped = capWire(text, 2000);
    expect(capped.length).toBeLessThanOrEqual(2000);
    expect(capped.endsWith("…")).toBe(true);
    // well formed: no lone surrogate anywhere
    expect(capped.isWellFormed()).toBe(true);
    expect(capped).toBe(`${"x".repeat(1998)}…`);
  });

  it("keeps a pair that fits whole", () => {
    expect(capWire(`ab\u{1F600}cdefgh`, 6)).toBe("ab\u{1F600}c…");
    expect(capWire(`ab\u{1F600}cdefgh`, 6).isWellFormed()).toBe(true);
  });

  it("is well formed at every cap over text full of astral characters", () => {
    const text = "\u{1F600}".repeat(50);
    for (let max = 1; max <= 100; max++)
      expect(capWire(text, max).isWellFormed(), `${max}`).toBe(true);
  });
});

/**
 * Every field the wire carries that is NOT text: a number, an enum, a boolean, a
 * list or a nested object. Its bound, where it has one, is a `WIRE_LIMITS` key
 * of its own. A field in neither this list nor `WIRE_FIELD_LIMITS` is a text
 * field with no cap, which is the one input that rejects a whole snapshot.
 */
const NOT_TEXT: Record<string, string[]> = {
  report: [
    "code_facts",
    "posture",
    "ce_score",
    "prs_open",
    "findings",
    "proven_fixes",
    "proven_transforms",
    "orphan_native_skips",
    "standards_report",
    "run",
  ],
  run: [
    "run_number",
    "mode",
    "pr_number",
    "model_source",
    "runner_kind",
    "status",
    "duration_ms",
    "engine",
    "providers",
    "incomplete_sources",
    "refactor",
    "review",
  ],
  finding: [
    "severity",
    "category",
    "assessability",
    "line",
    "compliance",
    "risk_score",
    "suppressed",
    "suppression_source",
    "import_outcome",
  ],
  engine: [],
  provider: [],
  refactor: ["equivalence_verdict", "proposed_unproven", "moved_block_count", "uncovered_moves"],
  review: [
    "introduced",
    "resolved",
    "unchanged",
    "gate",
    "comments_posted",
    "comments_withheld",
    "suggestions_proven",
    "suggestions_unproven",
    "introduced_findings",
  ],
  review_finding: ["severity"],
  proven_fix: [],
  proven_transform: ["from_major", "to_major"],
  orphan_native_skip: ["line"],
  standards_report: [
    "conventions",
    "violations",
    "convention_departures",
    "conforming",
    "inconclusive",
    "summary",
  ],
  standards_summary: [
    "violations",
    "convention_departures",
    "conforming",
    "inconclusive",
    "applicable_rules",
    "files_scanned",
    "complete",
    "clean",
  ],
  standards_convention: ["verdict", "adopted", "total"],
  standards_rule: ["band", "count", "first"],
  standards_location: ["line"],
  standards_conforming: [],
  standards_inconclusive: [],
  code_facts: ["complete", "modules", "databases"],
  code_module: ["line", "kind"],
  code_database: ["line", "cloud", "status", "value", "unit", "value_line", "reason"],
};

describe("every field on the wire has a cap or is not text", () => {
  const { fields } = reportWireContract() as { fields: Record<string, string[]> };
  const limitsOf = WIRE_FIELD_LIMITS as Record<string, Record<string, string>>;

  it.each(Object.entries(fields))("%s", (group, names) => {
    const capped = Object.keys(limitsOf[group] ?? {});
    const notText = NOT_TEXT[group] ?? [];
    // each field is classified exactly one way
    expect(names.filter((n) => !capped.includes(n) && !notText.includes(n))).toEqual([]);
    expect(names.filter((n) => capped.includes(n) && notText.includes(n))).toEqual([]);
    // and neither list names a field the wire does not carry
    expect(capped.filter((n) => !names.includes(n))).toEqual([]);
    expect(notText.filter((n) => !names.includes(n))).toEqual([]);
  });

  it("points every capped field at a real limit", () => {
    for (const [group, map] of Object.entries(limitsOf)) {
      for (const [field, key] of Object.entries(map)) {
        const limit = (WIRE_LIMITS as Record<string, number>)[key];
        expect(limit, `${group}.${field} -> ${key}`).toBeGreaterThan(0);
      }
    }
  });

  it("covers every group the contract declares", () => {
    expect(Object.keys(NOT_TEXT).sort()).toEqual(Object.keys(fields).sort());
  });
});

describe("caps the Cloud holds tighter than the shared one", () => {
  it("gives a proven fix its own hint cap, below a finding's", () => {
    expect(WIRE_LIMITS.proven_fix_remediation_hint).toBe(600);
    expect(WIRE_LIMITS.remediation_hint).toBe(2000);
    expect(WIRE_LIMITS.native_skip_reason).toBe(2000);
    expect(WIRE_LIMITS.suppression_reason).toBe(500);
  });

  it("gives a finding's description its own cap, above a proven fix's", () => {
    const text = "d".repeat(2500);
    expect(clipField("finding", "description", text)).toHaveLength(2000);
    expect(clipField("proven_fix", "description", text)).toHaveLength(600);
  });

  it("clips by group and field, so the same name gets the right one of its two caps", () => {
    const hint = "h".repeat(1500);
    expect(clipField("finding", "remediation_hint", hint)).toBe(hint);
    const clipped = clipField("proven_fix", "remediation_hint", hint);
    expect(clipped).toHaveLength(600);
    expect(clipped.endsWith(TRUNCATION_MARKER)).toBe(true);
    const skip = "r".repeat(1500);
    expect(clipField("orphan_native_skip", "reason", skip)).toBe(skip);
    expect(clipField("finding", "suppression_reason", skip)).toHaveLength(500);
  });

  it("never returns a field longer than its cap, for every capped field", () => {
    for (const [group, map] of Object.entries(WIRE_FIELD_LIMITS)) {
      for (const [field, key] of Object.entries(map)) {
        const max = (WIRE_LIMITS as Record<string, number>)[key] as number;
        const out = (clipField as (g: string, f: string, t: string) => string)(
          group,
          field,
          "x".repeat(max + 10),
        );
        expect(out.length, `${group}.${field}`).toBeLessThanOrEqual(max);
      }
    }
  });
});

describe("sanitizeRunProviders drops what it cannot accept and never throws", () => {
  const aws = { source: "registry.terraform.io/hashicorp/aws", version: "6.12.0" };
  const azurerm = { source: "registry.terraform.io/hashicorp/azurerm", version: "5.15.0" };

  it("keeps valid entries in order", () => {
    expect(sanitizeRunProviders([aws, azurerm])).toEqual([aws, azurerm]);
  });

  it("omits the field when the value is not a list or nothing valid remains", () => {
    for (const bad of [undefined, null, "aws", 3, {}, aws, [], [null], [1, "x"], [{}]])
      expect(sanitizeRunProviders(bad), JSON.stringify(bad)).toBeUndefined();
  });

  it("drops an entry with a missing, mistyped, empty or over-long source or version", () => {
    const bad = [
      { source: aws.source },
      { version: "1.0.0" },
      { source: 5, version: "1.0.0" },
      { source: aws.source, version: 6 },
      { source: aws.source, version: "" },
      { source: aws.source, version: "1".repeat(65) },
      { source: `registry.terraform.io/hashicorp/${"a".repeat(200)}`, version: "1.0.0" },
    ];
    expect(sanitizeRunProviders([...bad, aws])).toEqual([aws]);
  });

  it("accepts the limits exactly", () => {
    const version = "1".repeat(64);
    expect(sanitizeRunProviders([{ source: aws.source, version }])).toEqual([
      { source: aws.source, version },
    ]);
    const source = `registry.terraform.io/hashicorp/${"a".repeat(200 - 32)}`;
    expect(source).toHaveLength(200);
    expect(sanitizeRunProviders([{ source, version: "1" }])).toHaveLength(1);
  });

  it("requires a lowercase host/namespace/type address", () => {
    for (const ok of [
      "registry.terraform.io/hashicorp/aws",
      "registry.opentofu.org/integrations/github",
      "example.com:8443/acme/my_provider",
    ])
      expect(PROVIDER_SOURCE_PATTERN.test(ok), ok).toBe(true);
    for (const bad of [
      "hashicorp/aws",
      "registry.terraform.io/HashiCorp/aws",
      "registry.terraform.io/hashicorp/aws/extra",
      "registry.terraform.io//aws",
      "https://registry.terraform.io/hashicorp/aws",
      " registry.terraform.io/hashicorp/aws",
      "registry.terraform.io/hashicorp/aws\n",
      "",
    ])
      expect(PROVIDER_SOURCE_PATTERN.test(bad), JSON.stringify(bad)).toBe(false);
  });

  it("carries only source and version", () => {
    expect(sanitizeRunProviders([{ ...aws, token: "secret" }])).toEqual([aws]);
  });

  it("keeps the first 50 valid entries, counting only the valid ones", () => {
    const many = Array.from({ length: 80 }, (_, i) => ({
      source: `registry.terraform.io/acme/p${i}`,
      version: "1.0.0",
    }));
    const out = sanitizeRunProviders([{ source: "nope", version: "1" }, ...many]);
    expect(out).toHaveLength(50);
    expect(out?.[0]).toEqual(many[0]);
    expect(out?.[49]).toEqual(many[49]);
  });
});

const moduleCall: CodeModule = {
  root: "",
  file: "main.tf",
  line: 3,
  address: "module.database",
  source: "terraform-aws-modules/rds/aws",
  version: "7.2.2",
  kind: "registry",
};

const database: CodeDatabase = {
  root: "infra",
  file: "infra/main.tf",
  line: 10,
  address: "module.database",
  type: "aws_db_instance",
  cloud: "aws",
  environment: "production",
  status: "set",
  value: 35,
  unit: "days",
  value_file: "infra/environments/production.tfvars",
  value_line: 4,
  reason: null,
};

const facts: CodeFacts = { complete: true, modules: [moduleCall], databases: [database] };

describe("code_facts on a report", () => {
  it("is an optional report field with the types' exact keys, enums and caps", () => {
    const { fields, enums, limits } = reportWireContract() as {
      fields: Record<string, string[]>;
      enums: Record<string, string[]>;
      limits: Record<string, number>;
    };
    expect(fields.report).toContain("code_facts");
    expect(fields.code_facts).toEqual(Object.keys(facts));
    expect(fields.code_module).toEqual(Object.keys(moduleCall));
    expect(fields.code_database).toEqual(Object.keys(database));
    expect(enums.module_kind).toEqual([...MODULE_KINDS]);
    expect(MODULE_KINDS).toEqual(["registry", "git", "local", "other"]);
    expect(enums.cloud).toEqual([...CLOUDS]);
    expect(CLOUDS).toEqual(["aws", "azure", "gcp"]);
    expect(enums.database_status).toEqual([...DATABASE_STATUSES]);
    expect(DATABASE_STATUSES).toEqual(["set", "default", "unknown"]);
    expect(enums.backup_unit).toEqual([...BACKUP_UNITS]);
    expect(BACKUP_UNITS).toEqual(["days", "backups"]);
    expect(enums.database_unknown_reason).toEqual([...DATABASE_UNKNOWN_REASONS]);
    expect(DATABASE_UNKNOWN_REASONS).toEqual(["from_outside_code", "computed", "unknown_module"]);
    expect(limits.code_modules).toBe(500);
    expect(limits.code_databases).toBe(500);
  });
});

describe("sanitizeCodeFacts drops what it cannot accept and never throws", () => {
  it("keeps valid facts as they are, with nulls", () => {
    expect(sanitizeCodeFacts(facts)).toEqual(facts);
    const unknown: CodeDatabase = {
      ...database,
      environment: null,
      status: "unknown",
      value: null,
      unit: "backups",
      value_file: null,
      value_line: null,
      reason: "computed",
    };
    const local: CodeModule = { ...moduleCall, version: null, kind: "local", source: "./x" };
    const value = { complete: false, modules: [local], databases: [unknown] };
    expect(sanitizeCodeFacts(value)).toEqual(value);
  });

  it("keeps empty lists, which say there are none, apart from a missing field", () => {
    const none = { complete: true, modules: [], databases: [] };
    expect(sanitizeCodeFacts(none)).toEqual(none);
    expect(sanitizeCodeFacts(undefined)).toBeUndefined();
  });

  it("omits the field when it or one of its lists has the wrong shape", () => {
    for (const bad of [
      null,
      "facts",
      3,
      [],
      {},
      { complete: true, modules: [] },
      { complete: true, databases: [] },
      { complete: true, modules: "none", databases: [] },
      { complete: true, modules: [], databases: {} },
    ])
      expect(sanitizeCodeFacts(bad), JSON.stringify(bad)).toBeUndefined();
  });

  it("never turns a list of unreadable entries into a list that says there are none", () => {
    expect(sanitizeCodeFacts({ ...facts, modules: [{}] })).toBeUndefined();
    expect(sanitizeCodeFacts({ ...facts, databases: [null, 1] })).toBeUndefined();
  });

  it.each([
    ["root", 1],
    ["root", "r".repeat(1025)],
    ["file", ""],
    ["file", "f".repeat(1025)],
    ["line", 0],
    ["line", 1.5],
    ["line", "3"],
    ["line", 2_147_483_648],
    ["address", ""],
    ["address", "a".repeat(513)],
    ["source", "s".repeat(513)],
    ["version", undefined],
    ["version", "v".repeat(129)],
    ["kind", "module"],
  ])("drops a module call with a bad %s and says the list is not complete", (field, value) => {
    const bad = { ...moduleCall, [field]: value };
    expect(sanitizeCodeFacts({ ...facts, modules: [bad, moduleCall] })).toEqual({
      ...facts,
      complete: false,
    });
  });

  it.each([
    ["root", null],
    ["file", ""],
    ["line", -1],
    ["address", 4],
    ["type", "t".repeat(257)],
    ["cloud", "oracle"],
    ["environment", "e".repeat(65)],
    ["environment", 1],
    ["status", "maybe"],
    ["value", -1],
    ["value", "7"],
    ["value", Number.NaN],
    ["unit", "weeks"],
    ["value_file", "f".repeat(1025)],
    ["value_line", 0],
    ["reason", "guess"],
    ["reason", undefined],
  ])("drops a database with a bad %s and says the list is not complete", (field, value) => {
    const bad = { ...database, [field]: value };
    expect(sanitizeCodeFacts({ ...facts, databases: [bad, database] })).toEqual({
      ...facts,
      complete: false,
    });
  });

  it("does not take a complete flag that is not true as complete", () => {
    for (const complete of [undefined, "true", 1])
      expect(sanitizeCodeFacts({ ...facts, complete })).toEqual({ ...facts, complete: false });
  });

  it("carries only the contract's keys", () => {
    expect(
      sanitizeCodeFacts({
        ...facts,
        token: "x",
        modules: [{ ...moduleCall, token: "x" }],
        databases: [{ ...database, password: "x" }],
      }),
    ).toEqual(facts);
  });

  it("keeps the first 500 of each list and says so", () => {
    const modules = Array.from({ length: 501 }, (_, i) => ({ ...moduleCall, line: i + 1 }));
    const databases = Array.from({ length: 501 }, (_, i) => ({ ...database, line: i + 1 }));
    const out = sanitizeCodeFacts({ complete: true, modules, databases });
    expect(out?.modules).toEqual(modules.slice(0, 500));
    expect(out?.databases).toEqual(databases.slice(0, 500));
    expect(out?.complete).toBe(false);
    const exact = { complete: true, modules: modules.slice(0, 500), databases: [] };
    expect(sanitizeCodeFacts(exact)).toEqual(exact);
  });
});
