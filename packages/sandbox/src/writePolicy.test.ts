import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setLogger } from "@arkwarden/core/logger";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { publishWritePolicy, type WritePolicy, writePolicyPath } from "./writePolicy.ts";

const FILENAME = "test-write-policy.json";

const policy: WritePolicy = {
  mode: "Guarded",
  root: "/repo",
  allowed: ["**/*.tf"],
  protected: ["prod/**"],
  vendored: [".arkwarden/modules/**"],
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

  it("warns about each glob this dialect would match literally, and still publishes the policy as given", () => {
    const odd: WritePolicy = {
      ...policy,
      allowed: ["**/*.{tf,tfvars}"],
      protected: ["prod/", "**/*.tf"],
      vendored: ["!vendor/**"],
    };
    publishWritePolicy({ tmpdir: dir, filename: FILENAME, buildPolicy: () => odd });
    const messages = warning.mock.calls.map((c) => String(c[0]));
    expect(messages).toHaveLength(3);
    expect(messages[0]).toContain("the allowed path glob `**/*.{tf,tfvars}` uses braces");
    expect(messages[1]).toContain("the protected path glob `prod/` ends in `/`");
    expect(messages[2]).toContain("the vendored path glob `!vendor/**` starts with `!`");
    expect(JSON.parse(readFileSync(writePolicyPath(dir, FILENAME), "utf8"))).toEqual(odd);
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

  it("does not follow a link planted at the staging name", () => {
    const victim = join(dir, "victim.txt");
    writeFileSync(victim, "keep");
    symlinkSync(victim, `${writePolicyPath(dir, FILENAME)}.${process.pid}.tmp`);
    publishWritePolicy({ tmpdir: dir, filename: FILENAME, buildPolicy: () => policy });
    expect(readFileSync(victim, "utf8")).toBe("keep");
    expect(JSON.parse(readFileSync(writePolicyPath(dir, FILENAME), "utf8"))).toEqual(policy);
  });

  it("does not use a staging name anyone could plant ahead of time", () => {
    publishWritePolicy({ tmpdir: dir, filename: FILENAME, buildPolicy: () => policy });
    // a pid-named directory, as the old predictable name would have collided with
    mkdirSync(`${writePolicyPath(dir, FILENAME)}.${process.pid}.tmp`);
    publishWritePolicy({
      tmpdir: dir,
      filename: FILENAME,
      buildPolicy: () => ({ ...policy, mode: "Fix" }),
    });
    expect(JSON.parse(readFileSync(writePolicyPath(dir, FILENAME), "utf8")).mode).toBe("Fix");
  });

  it("refuses every write, rather than leaving a permissive record in force, when a restriction cannot be published", () => {
    // the earlier record is the permissive no-mode one
    publishWritePolicy({ tmpdir: dir, filename: FILENAME, buildPolicy: () => null });
    const target = writePolicyPath(dir, FILENAME);
    expect(JSON.parse(readFileSync(target, "utf8"))).toEqual({ mode: "" });
    // a policy that cannot be serialised fails the write after the build succeeded
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    publishWritePolicy({
      tmpdir: dir,
      filename: FILENAME,
      buildPolicy: () => circular as unknown as WritePolicy,
    });
    expect(() => JSON.parse(readFileSync(target, "utf8"))).toThrow();
    expect(warning).toHaveBeenCalledWith(
      expect.stringContaining("every native write is refused until one is published"),
    );
    expect(readdirSync(dir)).toEqual([FILENAME]);
    // and a later successful publish restores a usable policy
    publishWritePolicy({ tmpdir: dir, filename: FILENAME, buildPolicy: () => policy });
    expect(JSON.parse(readFileSync(target, "utf8"))).toEqual(policy);
  });

  it("does not turn a failed CLEAR into a refusal: the earlier, stricter record stays", () => {
    publishWritePolicy({ tmpdir: dir, filename: FILENAME, buildPolicy: () => policy });
    const target = writePolicyPath(dir, FILENAME);
    rmSync(target);
    mkdirSync(target); // a rename of a file onto a directory fails
    expect(() =>
      publishWritePolicy({ tmpdir: dir, filename: FILENAME, buildPolicy: () => null }),
    ).not.toThrow();
    expect(warning).toHaveBeenCalledWith(
      expect.stringContaining("write-time path enforcement is disabled"),
    );
    expect(warning).not.toHaveBeenCalledWith(expect.stringContaining("every native write"));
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
