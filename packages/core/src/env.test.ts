import { afterEach, describe, expect, it, vi } from "vitest";

import { githubContext, hasEnvVar, readEnv, readEnvDir, requireEnvDir } from "./env.ts";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("hasEnvVar", () => {
  it("is true only for a set, non-empty value", () => {
    vi.stubEnv("SOME_VAR", "x");
    expect(hasEnvVar("SOME_VAR")).toBe(true);
    vi.stubEnv("SOME_VAR", "");
    expect(hasEnvVar("SOME_VAR")).toBe(false);
    vi.stubEnv("SOME_VAR", undefined);
    expect(hasEnvVar("SOME_VAR")).toBe(false);
  });
});

describe("readEnv", () => {
  it("trims and returns undefined for blank/unset", () => {
    vi.stubEnv("SOME_VAR", "  value  ");
    expect(readEnv("SOME_VAR")).toBe("value");
    vi.stubEnv("SOME_VAR", "   ");
    expect(readEnv("SOME_VAR")).toBeUndefined();
    vi.stubEnv("SOME_VAR", undefined);
    expect(readEnv("SOME_VAR")).toBeUndefined();
  });
});

describe("readEnvDir / requireEnvDir", () => {
  // The env-var NAME is the parameter that replaced the branded
  // INFRAWEAVER_TEMP_DIR constant; the messages below are the action's verbatim
  // strings, reproduced from the host-supplied name + hint.
  const TEMP_DIR_ENV = "INFRAWEAVER_TEMP_DIR";

  it("returns the shared temp dir when set", () => {
    vi.stubEnv(TEMP_DIR_ENV, "/tmp/infraweaver-abc");
    expect(readEnvDir(TEMP_DIR_ENV)).toBe("/tmp/infraweaver-abc");
    expect(requireEnvDir(TEMP_DIR_ENV)).toBe("/tmp/infraweaver-abc");
  });

  it("readEnvDir is undefined when unset; requireEnvDir throws", () => {
    vi.stubEnv(TEMP_DIR_ENV, undefined);
    expect(readEnvDir(TEMP_DIR_ENV)).toBeUndefined();
    expect(() => requireEnvDir(TEMP_DIR_ENV)).toThrow("INFRAWEAVER_TEMP_DIR not set");
  });

  it("surfaces the caller context and host hint in its message", () => {
    vi.stubEnv(TEMP_DIR_ENV, undefined);
    expect(() =>
      requireEnvDir(TEMP_DIR_ENV, {
        context: "checkout_pr",
        hint: "must run in infraweaver action context",
      }),
    ).toThrow("INFRAWEAVER_TEMP_DIR not set - checkout_pr must run in infraweaver action context");
  });

  it("falls back to the bare message when only one of context/hint is given", () => {
    vi.stubEnv(TEMP_DIR_ENV, undefined);
    expect(() => requireEnvDir(TEMP_DIR_ENV, { context: "checkout_pr" })).toThrow(
      "INFRAWEAVER_TEMP_DIR not set",
    );
  });
});

describe("githubContext", () => {
  it("maps the GITHUB_* env into a typed object, trimming blanks to undefined", () => {
    vi.stubEnv("GITHUB_REPOSITORY", "acme/platform");
    vi.stubEnv("GITHUB_SHA", "deadbeef");
    vi.stubEnv("GITHUB_REF_NAME", "main");
    vi.stubEnv("GITHUB_RUN_ID", "42");
    vi.stubEnv("GITHUB_ACTOR", "");
    const gh = githubContext();
    expect(gh.repository).toBe("acme/platform");
    expect(gh.sha).toBe("deadbeef");
    expect(gh.refName).toBe("main");
    expect(gh.runId).toBe("42");
    expect(gh.actor).toBeUndefined();
  });
});
