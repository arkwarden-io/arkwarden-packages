import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { buildErrorCase, type ErrorCaseInput } from "./errorCases.ts";
import { errorMessage, errorMessageOr } from "./errors.ts";

/**
 * `errorMessage` contract — the REFERENCE side.
 *
 * `contracts/error-message.json` pins the behaviour this module shares with the
 * Cloud's mirror (infraweaver-ui `src/utils/errors.ts`). The Cloud cannot depend on
 * this package (restricted registry — the same trade-off as `globToRegex`), so the
 * two are a deliberate MIRROR, and a mirror with nothing pinning it is just two
 * copies that will diverge the first time one side improves a fallback.
 *
 * Both repos carry the fixture and each side reads its own, so the guard is real in
 * an isolated CI run.
 */

const CONTRACT_PATH = fileURLToPath(
  new URL("../../../contracts/error-message.json", import.meta.url),
);

// The Cloud's copy, only when it's checked out as a sibling (local dev).
const SIBLING_CONTRACT = fileURLToPath(
  new URL("../../../../infraweaver-ui/contracts/error-message.json", import.meta.url),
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

describe("errorMessage contract — reference implementation", () => {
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
          `${c.name} drifted from contracts/error-message.json — this module and the Cloud ` +
            "mirror must stay behaviourally identical.",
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

const siblingPresent = existsSync(SIBLING_CONTRACT);
const norm = (s: string) => s.replaceAll("\r\n", "\n").trimEnd();

describe.skipIf(!siblingPresent)("cross-repo contract copies", () => {
  it("this repo's contract is byte-identical to the Cloud's copy", () => {
    expect(
      norm(readFileSync(SIBLING_CONTRACT, "utf8")),
      "contracts/error-message.json differs between infraweaver-packages and infraweaver-ui — " +
        "update both copies in the same change.",
    ).toBe(norm(readFileSync(CONTRACT_PATH, "utf8")));
  });
});

describe("cross-repo contract drift guard", () => {
  it(
    siblingPresent
      ? "ran against the sibling infraweaver-ui checkout"
      : "skipped (no ../infraweaver-ui sibling)",
    () => {
      expect(typeof siblingPresent).toBe("boolean");
    },
  );
});
