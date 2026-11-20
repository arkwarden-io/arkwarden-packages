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
  "IW_TEST_MIXED_TOKEN",
  "iw_test_mixed_token",
  "Iw_Test_Mixed_Token",
  "IW_TEST_SINGLE_TOKEN",
  "iw_test_single_token",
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
    process.env.iw_test_single_token = "v1";
    normalizeEnv();
    expect(process.env.IW_TEST_SINGLE_TOKEN).toBe("v1");
    expect(Object.keys(process.env)).not.toContain("iw_test_single_token");
  });

  it("leaves an already-uppercase key alone", () => {
    process.env.IW_TEST_SINGLE_TOKEN = "v1";
    const warn = vi.spyOn(log, "warning").mockImplementation(() => {});
    normalizeEnv();
    expect(process.env.IW_TEST_SINGLE_TOKEN).toBe("v1");
    expect(warn).not.toHaveBeenCalledWith(expect.stringMatching(/IW_TEST_SINGLE_TOKEN/));
  });

  it("collapses same-value variants to the uppercase key without a conflict warning", () => {
    process.env.iw_test_mixed_token = "same";
    process.env.Iw_Test_Mixed_Token = "same";
    const warn = vi.spyOn(log, "warning").mockImplementation(() => {});
    normalizeEnv();
    expect(process.env.IW_TEST_MIXED_TOKEN).toBe("same");
    expect(Object.keys(process.env)).not.toContain("iw_test_mixed_token");
    expect(Object.keys(process.env)).not.toContain("Iw_Test_Mixed_Token");
    expect(warn).not.toHaveBeenCalledWith(expect.stringMatching(/conflict/));
  });

  it("on a value CONFLICT, warns naming every variant and keeps the uppercase one", () => {
    process.env.IW_TEST_MIXED_TOKEN = "upper-wins";
    process.env.iw_test_mixed_token = "lower";
    const warn = vi.spyOn(log, "warning").mockImplementation(() => {});
    normalizeEnv();
    expect(process.env.IW_TEST_MIXED_TOKEN).toBe("upper-wins");
    expect(Object.keys(process.env)).not.toContain("iw_test_mixed_token");
    expect(warn).toHaveBeenCalledWith(
      expect.stringMatching(
        /env var conflict: .*IW_TEST_MIXED_TOKEN.*iw_test_mixed_token.*using uppercase IW_TEST_MIXED_TOKEN/,
      ),
    );
  });

  it("on a conflict with NO uppercase variant present, keeps the first variant seen and still warns", () => {
    process.env.iw_test_mixed_token = "first";
    process.env.Iw_Test_Mixed_Token = "second";
    const warn = vi.spyOn(log, "warning").mockImplementation(() => {});
    normalizeEnv();
    expect(["first", "second"]).toContain(process.env.IW_TEST_MIXED_TOKEN);
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/env var conflict/));
  });
});
