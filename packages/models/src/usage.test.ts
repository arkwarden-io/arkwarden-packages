import { describe, expect, it } from "vitest";
import { formatCostUsd } from "./usage.ts";

describe("formatCostUsd", () => {
  it("formats to 4 decimal places with a leading zero", () => {
    expect(formatCostUsd(0.1234567)).toBe("0.1235");
    expect(formatCostUsd(0.5)).toBe("0.5000");
  });

  it("keeps whole-dollar and zero costs unambiguous", () => {
    expect(formatCostUsd(12)).toBe("12.0000");
    expect(formatCostUsd(0)).toBe("0.0000");
  });
});
