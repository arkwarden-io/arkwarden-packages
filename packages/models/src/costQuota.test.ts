import { describe, expect, it } from "vitest";
import {
  CostQuotaExceededError,
  createCostQuota,
  inspectRunCostQuota,
  parseRunCostQuota,
  RUN_COST_QUOTA_INPUT,
  resolveRunCostQuota,
} from "./costQuota.ts";

describe("createCostQuota", () => {
  it("charges the increase, not the reported total", () => {
    const quota = createCostQuota(10);
    expect(quota.observe("a", 3)).toBe(false);
    expect(quota.used()).toBe(3);
    expect(quota.observe("a", 7)).toBe(false);
    expect(quota.used()).toBe(7);
  });

  it("does not double-count a harness that replaces its running total", () => {
    // Claude Code's terminal result event REPLACES the per-message accumulation
    // with the authoritative figure — the quota must charge the delta only.
    const quota = createCostQuota(100);
    quota.observe("a", 4.5);
    quota.observe("a", 5); // authoritative replacement, not 4.5 + 5
    expect(quota.used()).toBe(5);
  });

  it("never decreases when a source reports a smaller total", () => {
    const quota = createCostQuota(100);
    quota.observe("a", 8);
    quota.observe("a", 2);
    expect(quota.used()).toBe(8);
  });

  it("sums independent sources — a retry starts a fresh accumulator", () => {
    const quota = createCostQuota(100);
    quota.observe("attempt#1", 6);
    quota.observe("attempt#2", 6);
    expect(quota.used()).toBe(12);
  });

  it("reports exhaustion from observe() and from exhausted()", () => {
    const quota = createCostQuota(10);
    expect(quota.observe("a", 9.99)).toBe(false);
    expect(quota.exhausted()).toBe(false);
    expect(quota.observe("a", 10)).toBe(true); // >= trips, exactly at the limit
    expect(quota.exhausted()).toBe(true);
  });

  it("latches — a later smaller figure cannot un-exhaust it", () => {
    const quota = createCostQuota(5);
    quota.observe("a", 6);
    expect(quota.exhausted()).toBe(true);
    expect(quota.observe("b", 0.01)).toBe(true);
    expect(quota.exhausted()).toBe(true);
  });

  it("a spawn that starts after exhaustion trips on its first observation, even at zero", () => {
    // The Claude harness only learns cost at its terminal result event, so the
    // early stop for a NEXT spawn is this: its first observe() of any figure —
    // including 0 — returns the latched verdict before anything is spent.
    const quota = createCostQuota(5);
    quota.observe("spawn#1", 7);
    expect(quota.observe("spawn#2", 0)).toBe(true);
  });

  it("drops values a provider should never have sent", () => {
    const quota = createCostQuota(10);
    quota.observe("a", Number.NaN);
    quota.observe("a", -3);
    quota.observe("a", Number.POSITIVE_INFINITY);
    expect(quota.used()).toBe(0);
    expect(quota.exhausted()).toBe(false);
  });

  it("gap() names the numbers, says the results are incomplete, and names the input", () => {
    const quota = createCostQuota(5);
    quota.observe("a", 6.128);
    const gap = quota.gap();
    expect(gap).toContain("$6.13");
    expect(gap).toContain("$5.00");
    expect(gap).toContain("INCOMPLETE");
    expect(gap).toContain(RUN_COST_QUOTA_INPUT);
  });

  it("degrades to unlimited only for an explicit zero (or infinite) limit", () => {
    for (const limit of [0, Number.POSITIVE_INFINITY]) {
      const quota = createCostQuota(limit);
      quota.observe("a", 1_000_000);
      expect(quota.exhausted()).toBe(false);
    }
  });

  it("refuses a NaN, negative or non-number limit instead of never tripping", () => {
    for (const limit of [Number.NaN, -1, -0.01, Number.NEGATIVE_INFINITY, undefined, "5"]) {
      expect(() => createCostQuota(limit as number), String(limit)).toThrow(RangeError);
    }
    expect(() => createCostQuota(Number.NaN)).toThrow(/createCostQuota.*NaN/);
  });
});

describe("the unlimited quota, reached through createCostQuota(0)", () => {
  it("still counts, but never trips", () => {
    const quota = createCostQuota(0);
    expect(quota.observe("a", 1_000_000)).toBe(false);
    expect(quota.used()).toBe(1_000_000);
    expect(quota.exhausted()).toBe(false);
    expect(quota.gap()).toBe("");
  });
});

describe("parseRunCostQuota / resolveRunCostQuota", () => {
  it("parses non-negative decimals, including the 0 opt-out", () => {
    expect(parseRunCostQuota("0")).toBe(0);
    expect(parseRunCostQuota("200")).toBe(200);
    expect(parseRunCostQuota("12.50")).toBe(12.5);
    expect(parseRunCostQuota(" 25 ")).toBe(25);
    expect(parseRunCostQuota("1_000")).toBe(1000);
  });

  it("rejects strings a prefix-parse would quietly mangle", () => {
    // parseFloat("1e2") is 100 and parseFloat("5.") is 5 — an operator who
    // wrote either did not write a number this input accepts.
    for (const raw of ["1e2", ".5", "5.", "$5", "-1", "5 USD", "abc", ""]) {
      expect(parseRunCostQuota(raw)).toBeUndefined();
    }
  });

  it("returns undefined for undefined, so the default applies", () => {
    expect(parseRunCostQuota(undefined)).toBeUndefined();
  });

  it("defaults to a bound that is on, not off", () => {
    // The default is internal to the module, so the number is pinned here.
    expect(resolveRunCostQuota(undefined)).toBe(200);
    expect(resolveRunCostQuota(undefined)).toBeGreaterThan(0);
    expect(resolveRunCostQuota(0)).toBe(0); // the explicit opt-out survives
    expect(resolveRunCostQuota(50)).toBe(50);
  });
});

describe("CostQuotaExceededError", () => {
  it("is recognisable to retry paths, which must never retry a spend stop", () => {
    const err = new CostQuotaExceededError("stopped");
    expect(err).toBeInstanceOf(CostQuotaExceededError);
    expect(err.code).toBe("COST_QUOTA_EXCEEDED");
    expect(new Error("stopped")).not.toBeInstanceOf(CostQuotaExceededError);
  });
});

describe("input inspection, and numbers that are not numbers", () => {
  it("keeps absent, invalid and ok apart", () => {
    expect(inspectRunCostQuota(undefined)).toEqual({ kind: "absent" });
    expect(inspectRunCostQuota("  ")).toEqual({ kind: "absent" });
    expect(inspectRunCostQuota("12.50")).toEqual({ kind: "ok", value: 12.5 });
    expect(inspectRunCostQuota("0")).toEqual({ kind: "ok", value: 0 });
    for (const raw of ["$5", "5 USD", "5,00", "1e2", ".5", "-1"]) {
      expect(inspectRunCostQuota(raw), raw).toEqual({ kind: "invalid", raw });
    }
  });

  it("counts observations it could not price", () => {
    const quota = createCostQuota(10);
    quota.observe("a", 1);
    expect(quota.unusable()).toBe(0);
    quota.observe("a", undefined as unknown as number);
    quota.observe("b", Number.NaN);
    expect(quota.unusable()).toBe(2);
    expect(quota.used()).toBe(1);
  });
});
