import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { WRITE_GATE_HELPERS_SOURCE } from "./writeGateSource.ts";

/**
 * `WRITE_GATE_HELPERS_SOURCE` is SOURCE TEXT: the path-decision half of the
 * write-time gates, embedded verbatim into the standalone hook scripts both
 * agent runtimes drop in the run tmpdir. Nothing imports it as code, so an
 * ordinary unit test never executes it — coverage read 0% and every rule in it
 * (deny before allow, case-insensitive deny, symlink escape, fail-closed on a
 * malformed policy) was enforced only by the consumers' end-to-end harness
 * tests. Here it is materialised as a real module and exercised directly.
 */

type Policy = {
  mode?: string;
  root?: string;
  allowed?: unknown;
  protected?: unknown;
  vendored?: unknown;
};
type Gate = {
  refuseWrite: (policy: Policy, rawPath: string, root: string) => string | null;
  readWritePolicy: (policyPath: string) => Policy | null;
  repoRelativePath: (rawPath: string, root: string) => string | null;
};

let work: string;
let repo: string;
let gate: Gate;

beforeAll(async () => {
  work = mkdtempSync(join(tmpdir(), "infraweaver-write-gate-"));
  repo = join(work, "repo");
  mkdirSync(join(repo, "modules", "net"), { recursive: true });
  mkdirSync(join(repo, "prod"), { recursive: true });
  mkdirSync(join(work, "outside"), { recursive: true });
  writeFileSync(join(repo, "main.tf"), "");
  writeFileSync(join(repo, "prod", "main.tf"), "");
  // The emitted helpers are dependency-free ESM; appending an export list turns
  // the text into an importable module without changing a line of it.
  const modulePath = join(work, "gate.mjs");
  writeFileSync(
    modulePath,
    `${WRITE_GATE_HELPERS_SOURCE}\nexport { refuseWrite, readWritePolicy, repoRelativePath };\n`,
  );
  gate = (await import(pathToFileURL(modulePath).href)) as Gate;
});

afterAll(() => {
  rmSync(work, { recursive: true, force: true });
});

const policy = (overrides: Partial<Policy> = {}): Policy => ({
  mode: "Remediate",
  root: repo,
  allowed: ["**/*.tf", "**/*.tfvars"],
  protected: ["prod/**"],
  vendored: [".terraform/modules/**"],
  ...overrides,
});

describe("refuseWrite — the order of the gates", () => {
  it("allows an in-scope Terraform write", () => {
    expect(gate.refuseWrite(policy(), "modules/net/vpc.tf", repo)).toBeNull();
    expect(gate.refuseWrite(policy(), join(repo, "main.tf"), repo)).toBeNull();
  });

  it("refuses a write OUTSIDE the allow-list, naming the mode and the allowed globs", () => {
    const why = gate.refuseWrite(policy(), "README.md", repo);
    expect(why).toMatch(/Terraform-only guardrail/);
    expect(why).toMatch(/\*\*\/\*\.tf/);
    expect(why).toMatch(/Remediate must only touch Terraform files/);
  });

  it("checks protected_paths BEFORE the allow-list — a .tf inside prod/ is still refused", () => {
    const why = gate.refuseWrite(policy(), "prod/main.tf", repo);
    expect(why).toMatch(/protected-paths guardrail/);
    expect(why).toMatch(/prod\/\*\*/);
    expect(why).toMatch(/Leave this file for a human/);
  });

  it("refuses a write into the vendored module cache with the call-site guidance", () => {
    const why = gate.refuseWrite(policy(), ".terraform/modules/vpc/main.tf", repo);
    expect(why).toMatch(/read-only module guardrail/);
    expect(why).toMatch(/CALL SITE/);
  });

  it("matches the deny-lists case-insensitively (macOS/Windows resolve PROD/ and prod/ to one file)", () => {
    expect(gate.refuseWrite(policy(), "PROD/main.tf", repo)).toMatch(/protected-paths/);
    expect(gate.refuseWrite(policy({ protected: ["PROD/**"] }), "prod/main.tf", repo)).toMatch(
      /protected-paths/,
    );
  });

  it("keeps the allow-list case-SENSITIVE — failing closed there is an inconvenience, not a hole", () => {
    expect(gate.refuseWrite(policy(), "main.TF", repo)).toMatch(/Terraform-only guardrail/);
  });

  it("refuses a path that escapes the workspace, lexically or via '..'", () => {
    expect(gate.refuseWrite(policy(), "../outside/main.tf", repo)).toMatch(
      /outside the repository workspace/,
    );
    expect(gate.refuseWrite(policy(), join(work, "outside", "x.tf"), repo)).toMatch(
      /outside the repository workspace/,
    );
  });

  it("refuses the repo root itself", () => {
    expect(gate.refuseWrite(policy(), repo, repo)).toMatch(/outside the repository workspace/);
  });

  it("FAILS CLOSED when the policy's allow-list is missing or malformed", () => {
    expect(gate.refuseWrite(policy({ allowed: undefined }), "main.tf", repo)).toMatch(
      /Terraform-only guardrail/,
    );
    expect(gate.refuseWrite(policy({ allowed: "**/*.tf" }), "main.tf", repo)).toMatch(
      /Terraform-only guardrail/,
    );
  });

  it("treats a malformed deny-list as empty rather than throwing — the allow-list still decides", () => {
    expect(
      gate.refuseWrite(policy({ protected: "prod/**", vendored: 42 }), "main.tf", repo),
    ).toBeNull();
    expect(
      gate.refuseWrite(policy({ protected: undefined, vendored: undefined }), "README.md", repo),
    ).toMatch(/Terraform-only/);
  });
});

describe("repoRelativePath — the symlink and drive cases the lexical resolver misses", () => {
  it("resolves to a POSIX repo-relative path", () => {
    expect(gate.repoRelativePath("modules/net/vpc.tf", repo)).toBe("modules/net/vpc.tf");
    expect(gate.repoRelativePath(join(repo, "modules", "net", "vpc.tf"), repo)).toBe(
      "modules/net/vpc.tf",
    );
  });

  it("returns null for the root, '..' and anything above it", () => {
    expect(gate.repoRelativePath(repo, repo)).toBeNull();
    expect(gate.repoRelativePath("..", repo)).toBeNull();
    expect(gate.repoRelativePath("../outside/x.tf", repo)).toBeNull();
  });

  it("follows a symlink planted INSIDE the checkout to where the write would actually land", () => {
    // "link" -> "../outside": lexically `link/x.tf` is inside the repo and
    // matches `**/*.tf`; the bytes would land outside, where the push-time gate
    // never sees them because `git diff` does not report it.
    const link = join(repo, "link");
    try {
      symlinkSync(join(work, "outside"), link, "dir");
    } catch {
      // Symlink creation needs a privilege on some Windows setups; the case is
      // then unverifiable here rather than falsely green.
      return;
    }
    expect(gate.repoRelativePath("link/x.tf", repo)).toBeNull();
    expect(gate.refuseWrite(policy(), "link/x.tf", repo)).toMatch(
      /outside the repository workspace/,
    );
  });

  it("resolves through the deepest EXISTING ancestor for a file that does not exist yet", () => {
    expect(gate.repoRelativePath("modules/net/brand-new/deep/file.tf", repo)).toBe(
      "modules/net/brand-new/deep/file.tf",
    );
  });
});

describe("readWritePolicy", () => {
  it("returns the parsed policy for a guarded mode", () => {
    const p = join(work, "policy.json");
    writeFileSync(p, JSON.stringify(policy()));
    expect(gate.readWritePolicy(p)).toMatchObject({ mode: "Remediate", root: repo });
  });

  it("returns null — 'no guarded mode selected' — when mode is absent or empty", () => {
    const p = join(work, "policy-nomode.json");
    writeFileSync(p, JSON.stringify(policy({ mode: "" })));
    expect(gate.readWritePolicy(p)).toBeNull();
    writeFileSync(p, JSON.stringify({ root: repo, allowed: [] }));
    expect(gate.readWritePolicy(p)).toBeNull();
  });

  it("returns null when the root is missing — a policy that cannot anchor cannot judge", () => {
    const p = join(work, "policy-noroot.json");
    writeFileSync(p, JSON.stringify(policy({ root: "" })));
    expect(gate.readWritePolicy(p)).toBeNull();
  });

  it("returns null for a missing or unparseable file (the push-time gate stays the backstop)", () => {
    expect(gate.readWritePolicy(join(work, "does-not-exist.json"))).toBeNull();
    const p = join(work, "policy-bad.json");
    writeFileSync(p, "{not json");
    expect(gate.readWritePolicy(p)).toBeNull();
  });
});
