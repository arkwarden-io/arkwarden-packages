import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { POLICY_OPERATORS } from "./operators.ts";
import { POLICY_OPERATORS as FROM_SPEC, type PolicyRuleSpec } from "./spec.ts";

describe("the operator vocabulary a browser bundle can import", () => {
  it("is the same list ./spec exports", () => {
    expect(FROM_SPEC).toBe(POLICY_OPERATORS);
  });

  it("imports nothing, so no Node built-in rides along into a client bundle", () => {
    const source = readFileSync(fileURLToPath(new URL("./operators.ts", import.meta.url)), "utf8");
    expect(source).not.toMatch(/^\s*import\b/m);
    expect(source).not.toMatch(/require\(|from\s+["']/);
  });
});

describe("importing ./spec", () => {
  afterEach(() => {
    vi.doUnmock("node:vm");
    vi.resetModules();
  });

  it("creates no vm context until a pattern is first matched", async () => {
    const actual = await vi.importActual<typeof import("node:vm")>("node:vm");
    const createContext = vi.fn(actual.createContext);
    vi.resetModules();
    vi.doMock("node:vm", () => ({ ...actual, createContext }));
    const spec = await import("./spec.ts");
    expect(createContext).not.toHaveBeenCalled();

    const rule: PolicyRuleSpec = {
      id: "name-shape",
      title: "Names are lower case",
      source_requirement: "Names shall be lower case.",
      resource_type: "aws_s3_bucket",
      attribute: "bucket",
      operator: "matches",
      value: "^a+$",
      when_absent: "violation",
      severity: "high",
      theme: "encryption-at-rest",
      message: "Use lower case.",
    };
    expect(spec.valueSatisfies(rule, "aaa")).toBe(true);
    expect(spec.valueSatisfies(rule, "aab")).toBe(false);
    expect(createContext).toHaveBeenCalledTimes(1);
  });
});
