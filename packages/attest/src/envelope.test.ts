import { describe, expect, it } from "vitest";
import { buildSuppressionSummary, type SuppressionWaiver } from "./envelope.ts";

describe("buildSuppressionSummary (what the posture excludes)", () => {
  const waiver = (over: Partial<SuppressionWaiver> = {}): SuppressionWaiver => ({
    rule_id: "checkov:CKV_AWS_18",
    severity: "high",
    file: "s3.tf",
    line: 4,
    reason: "public assets bucket, access logging handled at the CDN",
    source: "inline",
    expires: null,
    ...over,
  });

  it("tallies by mechanism (inline vs policy)", () => {
    const s = buildSuppressionSummary([
      waiver(),
      waiver(),
      waiver({ source: "policy", expires: "2027-01-01" }),
    ]);
    expect(s.count).toBe(3);
    expect(s.by_source).toEqual({ inline: 2, policy: 1 });
  });

  it("carries a third-party skip's provenance through the reason, not a claimed source", () => {
    // The pipeline appends `[via <tool> skip]` when it honours ANOTHER scanner's
    // directive. The waiver's `source` has no `native` member, so the summary
    // surfaces what is actually recorded rather than inventing a tally.
    const s = buildSuppressionSummary([waiver({ reason: "public assets [via checkov skip]" })]);
    expect(s.by_source).toEqual({ inline: 1 });
    expect(s.entries[0]?.reason).toContain("[via checkov skip]");
    expect(s.does_not_assert).toMatch(/neither authored nor reviewed here/);
  });

  it("counts open-ended waivers — the ones with no review date", () => {
    const s = buildSuppressionSummary([waiver(), waiver({ expires: "2027-01-01" })]);
    expect(s.never_expire).toBe(1);
  });

  it("carries each entry's reason and expiry into the signed bytes", () => {
    const s = buildSuppressionSummary([waiver({ expires: "2027-01-01" })]);
    expect(s.entries[0]).toMatchObject({
      rule_id: "checkov:CKV_AWS_18",
      file: "s3.tf",
      line: 4,
      reason: "public assets bucket, access logging handled at the CDN",
      expires: "2027-01-01",
    });
  });

  it("never claims a suppressed finding was FIXED", () => {
    const s = buildSuppressionSummary([waiver()]);
    expect(s.asserts).toMatch(/1 finding\(s\) were excluded/);
    expect(s.does_not_assert).toMatch(/not a remediation/);
    expect(s.does_not_assert).toMatch(/expired waiver resurfaces/);
  });

  it("is honest when nothing was silenced — count 0 with an explicit assertion", () => {
    const s = buildSuppressionSummary([]);
    expect(s.count).toBe(0);
    expect(s.never_expire).toBe(0);
    expect(s.entries).toEqual([]);
    expect(s.asserts).toMatch(/no finding was suppressed/);
  });
});
