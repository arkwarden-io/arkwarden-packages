import { describe, expect, it } from "vitest";
import { reportWireContract } from "./contract.ts";
import { CONTROL_IDS } from "./controls.ts";
import {
  ASSESSABILITIES,
  CONVENTION_VERDICTS,
  POSTURES,
  RUN_MODES,
  SEVERITIES,
  STANDARDS_BANDS,
} from "./enums.ts";
import { capWire, TRUNCATION_MARKER, WIRE_LIMITS } from "./limits.ts";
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
    expect(Object.keys(doc.enums)).toHaveLength(10);
    expect(Object.keys(doc.fields)).toHaveLength(14);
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
