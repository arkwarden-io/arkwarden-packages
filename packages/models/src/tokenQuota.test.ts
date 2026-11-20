import { describe, expect, it } from "vitest";
import {
  CACHE_READ_NOTE,
  createTokenQuota,
  inspectRunTokenQuota,
  parseRunTokenQuota,
  RUN_TOKEN_QUOTA_INPUT,
  resolveRunTokenQuota,
} from "./tokenQuota.ts";

/** What a component breakdown is charged as. The summing is module-private, so
 *  it is asserted through the quota that consumes it. */
function charged(components: Record<string, number>): number {
  const quota = createTokenQuota(Number.MAX_SAFE_INTEGER);
  quota.observe("a", components);
  return quota.used();
}

describe("charging a component breakdown", () => {
  it("sums every component — cache reads are work too, at a tenth", () => {
    expect(charged({ input: 10, output: 5, cacheRead: 100, cacheWrite: 20 })).toBe(45);
  });

  /** A healthy long run re-reads its cached prompt every turn; counted 1:1 that
   *  stopped a legitimate Remediate after four minutes. */
  it("does not let cache reads dominate the count", () => {
    expect(charged({ input: 100_000, output: 20_000, cacheRead: 2_000_000 })).toBe(320_000);
  });

  it("treats missing components as zero", () => {
    expect(charged({})).toBe(0);
    expect(charged({ output: 7 })).toBe(7);
  });

  /** The numbers come from a provider response, not from us. */
  it("drops values a provider should never have sent", () => {
    expect(charged({ input: -5, output: 10 })).toBe(10);
    expect(charged({ input: Number.NaN, output: 10 })).toBe(10);
    expect(charged({ input: Number.POSITIVE_INFINITY, output: 10 })).toBe(10);
  });
});

describe("createTokenQuota", () => {
  it("charges the increase, not the reported total", () => {
    const q = createTokenQuota(1000);
    q.observe("a", { output: 100 });
    expect(q.used()).toBe(100);
    q.observe("a", { output: 250 });
    expect(q.used()).toBe(250);
  });

  /**
   * THE DOUBLE-COUNT THIS PREVENTS. Claude Code accumulates per-message usage
   * and then replaces the running total with the authoritative figure from the
   * terminal `result` event. A `+=` over those reports would charge the run
   * roughly twice and trip the quota on a perfectly healthy run.
   */
  it("does not double-count a harness that replaces its running total", () => {
    const q = createTokenQuota(1000);
    q.observe("attempt-1", { input: 40, output: 60 }); // accumulated per-message
    q.observe("attempt-1", { input: 40, output: 60 }); // authoritative result event
    expect(q.used()).toBe(100);
  });

  it("never decreases when a source reports a smaller total", () => {
    const q = createTokenQuota(1000);
    q.observe("a", { output: 300 });
    q.observe("a", { output: 10 });
    expect(q.used()).toBe(300);
  });

  it("sums independent sources — a retry starts a fresh accumulator", () => {
    const q = createTokenQuota(1000);
    q.observe("attempt-1", { output: 300 });
    q.observe("attempt-2", { output: 200 });
    expect(q.used()).toBe(500);
  });

  it("accepts a pre-summed total as well as components", () => {
    const q = createTokenQuota(1000);
    expect(q.observe("a", 400)).toBe(false);
    expect(q.used()).toBe(400);
  });

  it("reports exhaustion from observe() and from exhausted()", () => {
    const q = createTokenQuota(500);
    expect(q.observe("a", { output: 499 })).toBe(false);
    expect(q.exhausted()).toBe(false);
    expect(q.observe("a", { output: 500 })).toBe(true);
    expect(q.exhausted()).toBe(true);
  });

  /**
   * A quota that could un-exhaust would let a stopped run resume: the terminal
   * `result` event sometimes carries a figure lower than the accumulated one,
   * and that must not reopen a run we already decided to stop.
   */
  it("latches — a later smaller figure cannot un-exhaust it", () => {
    const q = createTokenQuota(100);
    q.observe("a", { output: 150 });
    expect(q.exhausted()).toBe(true);
    q.observe("b", { output: 1 });
    expect(q.exhausted()).toBe(true);
  });

  it("gap() names the numbers, says the results are incomplete, and names the input", () => {
    const q = createTokenQuota(1000);
    q.observe("a", { output: 1200 });
    const gap = q.gap();
    expect(gap).toContain("1,200");
    expect(gap).toContain("1,000");
    expect(gap).toContain("INCOMPLETE");
    expect(gap).toContain(RUN_TOKEN_QUOTA_INPUT);
    expect(gap).toContain(`(${CACHE_READ_NOTE})`);
    expect(CACHE_READ_NOTE).toContain("counts as a tenth");
    expect(gap).not.toContain("billable");
  });

  /** `0` is the explicit opt-out; every other route must reach a real bound. */
  it("degrades to unlimited only for an explicit zero (or infinite) limit", () => {
    expect(createTokenQuota(0).limit).toBe(0);
    expect(createTokenQuota(Number.POSITIVE_INFINITY).limit).toBe(0);
    expect(createTokenQuota(1).limit).toBe(1);
  });

  it("refuses a NaN, negative or non-number limit instead of never tripping", () => {
    for (const limit of [Number.NaN, -1, Number.NEGATIVE_INFINITY, undefined, "5"]) {
      expect(() => createTokenQuota(limit as number), String(limit)).toThrow(RangeError);
    }
    expect(() => createTokenQuota(Number.NaN)).toThrow(/createTokenQuota.*NaN/);
  });
});

describe("the unlimited quota, reached through createTokenQuota(0)", () => {
  it("still counts, but never trips", () => {
    const q = createTokenQuota(0);
    expect(q.observe("a", { output: 10_000_000_000 })).toBe(false);
    expect(q.exhausted()).toBe(false);
    expect(q.used()).toBe(10_000_000_000);
    expect(q.gap()).toBe("");
  });
});

describe("parseRunTokenQuota / resolveRunTokenQuota", () => {
  it("parses a non-negative integer, including the 0 opt-out", () => {
    expect(parseRunTokenQuota("500000")).toBe(500_000);
    expect(parseRunTokenQuota(" 42 ")).toBe(42);
    expect(parseRunTokenQuota("0")).toBe(0);
    // underscores, because `10_000_000` is much harder to miscount than `10000000`
    expect(parseRunTokenQuota("10_000_000")).toBe(10_000_000);
  });

  /**
   * A bare `parseInt` — which the neighbouring input parsers use — reads
   * `"1e6"` as `1` and `"5.5"` as `5`. For `max_prs` that is surprising; for a
   * token quota it is an outage, because a one-token limit aborts every run at
   * the first message. These must reach the default instead.
   */
  it("rejects prefix-parseable strings that would become a tiny quota", () => {
    expect(parseRunTokenQuota("1e6")).toBeUndefined();
    expect(parseRunTokenQuota("5.5")).toBeUndefined();
    expect(parseRunTokenQuota("10 million")).toBeUndefined();
    expect(resolveRunTokenQuota(parseRunTokenQuota("1e6"))).toBe(10_000_000);
  });

  /**
   * The load-bearing case: a typo must fall back to the DEFAULT, never to
   * unlimited. `parseRunTokenQuota` returning undefined and `0` meaning
   * unlimited are deliberately different values for that reason.
   */
  it("returns undefined for anything unparseable, so the default applies", () => {
    for (const raw of [undefined, "", "   ", "lots", "-5", "1e6", "5.5"]) {
      expect(parseRunTokenQuota(raw), `raw=${JSON.stringify(raw)}`).toBeUndefined();
    }
    expect(resolveRunTokenQuota(parseRunTokenQuota("lots"))).toBe(10_000_000);
    expect(resolveRunTokenQuota(parseRunTokenQuota(undefined))).toBe(10_000_000);
    // …while an explicit 0 survives resolution as the opt-out.
    expect(resolveRunTokenQuota(parseRunTokenQuota("0"))).toBe(0);
  });

  it("defaults to a bound that is on, not off", () => {
    // The default is internal to the module, so the number is pinned here.
    expect(resolveRunTokenQuota(undefined)).toBeGreaterThan(0);
    expect(createTokenQuota(resolveRunTokenQuota(undefined)).limit).toBe(10_000_000);
  });
});

describe("input inspection, and numbers that are not numbers", () => {
  it("keeps absent, invalid and ok apart", () => {
    expect(inspectRunTokenQuota(undefined)).toEqual({ kind: "absent" });
    expect(inspectRunTokenQuota("")).toEqual({ kind: "absent" });
    expect(inspectRunTokenQuota("2_000_000")).toEqual({ kind: "ok", value: 2_000_000 });
    for (const raw of ["2M", "2,000,000", "2e6", "2000000.0"]) {
      expect(inspectRunTokenQuota(raw), raw).toEqual({ kind: "invalid", raw });
    }
  });

  it("counts observations it could not read", () => {
    const quota = createTokenQuota(1000);
    quota.observe("a", 10);
    quota.observe("a", Number.NaN);
    expect(quota.unusable()).toBe(1);
    expect(quota.used()).toBe(10);
  });
});
