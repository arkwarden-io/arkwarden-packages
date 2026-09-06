import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { log } from "./logger.ts";
import { normalizeEnv } from "./normalizeEnv.ts";

/**
 * The case-folding half of `normalizeEnv` — `normalizeEnv.test.ts` covers the
 * whitespace/masking half. A workflow that sets `anthropic_api_key` (lower
 * case) is the common footgun this exists for; the conflict branch is what
 * happens when a repo sets BOTH casings with different values, which is a
 * misconfiguration that must be announced rather than silently resolved.
 */
const KEYS = [
  "IW_TEST_MIXED",
  "iw_test_mixed",
  "Iw_Test_Mixed",
  "IW_TEST_SINGLE",
  "iw_test_single",
];

let saved: Record<string, string | undefined>;
beforeEach(() => {
  saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
  for (const k of KEYS) delete process.env[k];
});
afterEach(() => {
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  vi.restoreAllMocks();
});

// Windows keeps `process.env` case-INSENSITIVE: `env.foo` and `env.FOO` are one
// entry, so two casings with different values cannot coexist and the fold is a
// no-op there. The branches under test only exist on a case-sensitive host —
// the same reason the Stryker config excludes `normalizeEnv.test.ts` on Windows.
describe.skipIf(process.platform === "win32")("normalizeEnv — case folding", () => {
  it("uppercases a lone lower-case key and removes the original", () => {
    process.env.iw_test_single = "v1";
    normalizeEnv();
    expect(process.env.IW_TEST_SINGLE).toBe("v1");
    expect(Object.keys(process.env)).not.toContain("iw_test_single");
  });

  it("leaves an already-uppercase key alone", () => {
    process.env.IW_TEST_SINGLE = "v1";
    const warn = vi.spyOn(log, "warning").mockImplementation(() => {});
    normalizeEnv();
    expect(process.env.IW_TEST_SINGLE).toBe("v1");
    expect(warn).not.toHaveBeenCalledWith(expect.stringMatching(/IW_TEST_SINGLE/));
  });

  it("collapses same-value variants to the uppercase key without a conflict warning", () => {
    process.env.iw_test_mixed = "same";
    process.env.Iw_Test_Mixed = "same";
    const warn = vi.spyOn(log, "warning").mockImplementation(() => {});
    normalizeEnv();
    expect(process.env.IW_TEST_MIXED).toBe("same");
    expect(Object.keys(process.env)).not.toContain("iw_test_mixed");
    expect(Object.keys(process.env)).not.toContain("Iw_Test_Mixed");
    expect(warn).not.toHaveBeenCalledWith(expect.stringMatching(/conflict/));
  });

  it("on a value CONFLICT, warns naming every variant and keeps the uppercase one", () => {
    process.env.IW_TEST_MIXED = "upper-wins";
    process.env.iw_test_mixed = "lower";
    const warn = vi.spyOn(log, "warning").mockImplementation(() => {});
    normalizeEnv();
    expect(process.env.IW_TEST_MIXED).toBe("upper-wins");
    expect(Object.keys(process.env)).not.toContain("iw_test_mixed");
    expect(warn).toHaveBeenCalledWith(
      expect.stringMatching(
        /env var conflict: .*IW_TEST_MIXED.*iw_test_mixed.*using uppercase IW_TEST_MIXED/,
      ),
    );
  });

  it("on a conflict with NO uppercase variant present, keeps the first variant seen and still warns", () => {
    process.env.iw_test_mixed = "first";
    process.env.Iw_Test_Mixed = "second";
    const warn = vi.spyOn(log, "warning").mockImplementation(() => {});
    normalizeEnv();
    expect(["first", "second"]).toContain(process.env.IW_TEST_MIXED);
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/env var conflict/));
  });
});
