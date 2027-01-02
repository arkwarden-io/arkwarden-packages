// SPDX-License-Identifier: AGPL-3.0-only
// The monthly price job: least rights, a token in one step only, nothing merged, and a clear
// stop without the token. The publish step's script runs here against a throwaway repository.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

type Step = { name?: string; uses?: string; run?: string; env?: Record<string, string> };
type Workflow = {
  on: Record<string, unknown>;
  permissions: Record<string, string>;
  jobs: Record<string, { permissions: Record<string, string>; steps: Step[] }>;
};

const text = readFileSync(new URL("../.github/workflows/prices.yml", import.meta.url), "utf8");
const workflow = parse(text) as Workflow;
const steps = workflow.jobs.refresh!.steps;
const publish = steps.find((step) => step.name === "Open a pull request")!;

describe("the price workflow", () => {
  it("runs monthly and by hand, with read access only", () => {
    expect(Object.keys(workflow.on).sort()).toEqual(["schedule", "workflow_dispatch"]);
    expect(workflow.permissions).toEqual({});
    expect(workflow.jobs.refresh!.permissions).toEqual({ contents: "read" });
  });

  it("pins every action to a commit", () => {
    for (const { uses } of steps.filter((step) => step.uses)) {
      expect(uses).toMatch(/@[0-9a-f]{40}$/);
    }
  });

  it("gives each secret to one step, and installs nothing", () => {
    const holders = (secret: string) =>
      steps.filter((step) => JSON.stringify(step).includes(`secrets.${secret}`));
    expect(holders("GOOGLE_PRICES_API_KEY")).toHaveLength(1);
    expect(holders("PRICES_PR_TOKEN")).toEqual([publish]);
    expect(steps.some((step) => /\b(npm|pnpm|npx)\b/.test(step.run ?? ""))).toBe(false);
  });

  it("merges nothing", () => {
    expect(text).not.toMatch(/gh pr merge|git merge|--auto\b/);
  });
});

/** A checkout as the job has it after the read, with or without a list that changed. */
function publishIn(changed: boolean) {
  const dir = mkdtempSync(join(tmpdir(), "prices-job-"));
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: dir });
  git("init", "-q");
  mkdirSync(join(dir, "catalogue/prices"), { recursive: true });
  writeFileSync(join(dir, "catalogue/prices/a.json"), "1");
  git("add", ".");
  git("commit", "-qm", "start", "--no-gpg-sign");
  if (changed) writeFileSync(join(dir, "catalogue/prices/a.json"), "2");
  return spawnSync("bash", ["-c", publish.run!], {
    cwd: dir,
    encoding: "utf8",
    env: { PATH: process.env.PATH, GH_TOKEN: "", REPORT: join(dir, "report.md") },
  });
}

describe("publishing without PRICES_PR_TOKEN", () => {
  it("fails with the name of the secret when a list changed", () => {
    const run = publishIn(true);
    expect(run.status).toBe(1);
    expect(run.stdout).toContain("::error title=PRICES_PR_TOKEN is not set::");
  });

  it("says that there is nothing to publish when no list changed", () => {
    const run = publishIn(false);
    expect(run.status).toBe(0);
    expect(run.stdout).toContain("No list was written");
  });
});
