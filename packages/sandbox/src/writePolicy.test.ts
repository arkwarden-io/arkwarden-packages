import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setLogger } from "@infraweaver-io/core/logger";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { publishWritePolicy, type WritePolicy, writePolicyPath } from "./writePolicy.ts";

const FILENAME = "test-write-policy.json";

const policy: WritePolicy = {
  mode: "Guarded",
  root: "/repo",
  allowed: ["**/*.tf"],
  protected: ["prod/**"],
  vendored: [".infraweaver/modules/**"],
};

let dir: string;
const warning = vi.fn();

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "write-policy-"));
  warning.mockClear();
  setLogger({ info: () => {}, warning, error: () => {}, success: () => {}, debug: () => {} });
});

afterEach(() => {
  setLogger(undefined);
  rmSync(dir, { recursive: true, force: true });
});

describe("publishWritePolicy", () => {
  it("publishes the derived policy as JSON at the named path", () => {
    publishWritePolicy({ tmpdir: dir, filename: FILENAME, buildPolicy: () => policy });
    const written = JSON.parse(readFileSync(writePolicyPath(dir, FILENAME), "utf8"));
    expect(written).toEqual(policy);
    expect(warning).not.toHaveBeenCalled();
  });

  it("publishes the no-restriction record for a null policy (clearing = publishing, not deleting)", () => {
    publishWritePolicy({ tmpdir: dir, filename: FILENAME, buildPolicy: () => policy });
    publishWritePolicy({ tmpdir: dir, filename: FILENAME, buildPolicy: () => null });
    const written = JSON.parse(readFileSync(writePolicyPath(dir, FILENAME), "utf8"));
    expect(written).toEqual({ mode: "" });
  });

  it("leaves no staging file behind (temp + atomic rename)", () => {
    publishWritePolicy({ tmpdir: dir, filename: FILENAME, buildPolicy: () => policy });
    expect(readdirSync(dir)).toEqual([FILENAME]);
  });

  // the load-bearing property of the thunk parameter: deriving the policy can
  // itself throw, and this runs on a hot path that must never fail a run.
  it("never throws when the BUILDER throws — warns and leaves the previous policy intact", () => {
    publishWritePolicy({ tmpdir: dir, filename: FILENAME, buildPolicy: () => policy });
    expect(() =>
      publishWritePolicy({
        tmpdir: dir,
        filename: FILENAME,
        buildPolicy: () => {
          throw new Error("repo root unresolvable");
        },
      }),
    ).not.toThrow();
    expect(warning).toHaveBeenCalledWith(
      expect.stringContaining("write-time path enforcement is disabled"),
    );
    // the previously published policy is untouched — no partial overwrite.
    const written = JSON.parse(readFileSync(writePolicyPath(dir, FILENAME), "utf8"));
    expect(written).toEqual(policy);
  });

  it("never throws when the tmpdir is unusable — degrades to no policy published", () => {
    expect(() =>
      publishWritePolicy({
        tmpdir: join(dir, "does", "not", "exist"),
        filename: FILENAME,
        buildPolicy: () => policy,
      }),
    ).not.toThrow();
    expect(warning).toHaveBeenCalledWith(
      expect.stringContaining("push-time guardrails still apply"),
    );
  });

  it("a concurrent reader sees old or new bytes, never a torn file", () => {
    // simulate the gate's read loop across repeated publishes: every observed
    // state must parse as JSON and be one of the two published records.
    publishWritePolicy({ tmpdir: dir, filename: FILENAME, buildPolicy: () => policy });
    const next: WritePolicy = { ...policy, mode: "OtherGuarded" };
    for (let i = 0; i < 25; i++) {
      publishWritePolicy({
        tmpdir: dir,
        filename: FILENAME,
        buildPolicy: () => (i % 2 === 0 ? next : policy),
      });
      const seen = JSON.parse(readFileSync(writePolicyPath(dir, FILENAME), "utf8"));
      expect(["Guarded", "OtherGuarded"]).toContain(seen.mode);
    }
  });
});
