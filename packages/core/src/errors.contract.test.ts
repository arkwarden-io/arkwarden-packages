import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { buildErrorCase, type ErrorCaseInput } from "./errorCases.ts";
import { errorMessage, errorMessageOr } from "./errors.ts";

/**
 * `errorMessage` contract — this module's own case set.
 *
 * `contracts/error-message.json` used to hold this module and a MIRROR of it in the
 * Cloud (arkwarden-cloud `src/utils/errors.ts`) in step, because the Cloud could not
 * depend on this package. That premise is gone: `arkwarden-cloud` declares
 * `@arkwarden-io/core` and imports `errorMessage` from it, so there is one
 * implementation and nothing to pin against.
 *
 * The fixture stays with an ordinary job — regression cases for this module.
 * `errorMessage` output is not internal: it reaches job logs, PR comments and error
 * bodies customers read, so a refactor that quietly reworded a fallback would change
 * every consumer's product text at once. The Cloud keeps its own copy and runs it
 * against the INSTALLED build, which is a consumer's expectation of a dependency
 * rather than a second source of truth — and that side still asserts the two fixture
 * copies are byte-identical.
 */

const CONTRACT_PATH = fileURLToPath(
  new URL("../../../contracts/error-message.json", import.meta.url),
);

type ErrorCase = {
  name: string;
  input: ErrorCaseInput;
  expected?: string;
  expectedContains?: string;
};

const contract = JSON.parse(readFileSync(CONTRACT_PATH, "utf-8")) as {
  version: number;
  cases: ErrorCase[];
};

describe("errorMessage contract", () => {
  it("reads a contract with cases (an empty fixture would pass everything)", () => {
    expect(contract.version).toBe(1);
    expect(contract.cases.length).toBeGreaterThanOrEqual(12);
  });

  for (const c of contract.cases) {
    it(c.name, () => {
      const actual = errorMessage(buildErrorCase(c.input));
      if (c.expectedContains !== undefined) {
        expect(actual).toContain(c.expectedContains);
      } else {
        expect(
          actual,
          `${c.name} drifted from contracts/error-message.json — this text reaches job logs, ` +
            "PR comments and error bodies customers read.",
        ).toBe(c.expected);
      }
    });
  }

  it("never returns an empty string for any case", () => {
    for (const c of contract.cases) {
      expect(errorMessage(buildErrorCase(c.input)).length, c.name).toBeGreaterThan(0);
    }
  });

  it("errorMessageOr swaps the fallback for exactly the unknown cases", () => {
    for (const c of contract.cases) {
      if (c.expected !== "unknown error") continue;
      expect(errorMessageOr(buildErrorCase(c.input), "FALLBACK"), c.name).toBe("FALLBACK");
    }
  });
});
