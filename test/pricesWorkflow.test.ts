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

const BOT = "41898282+github-actions[bot]@users.noreply.github.com";

/**
 * A run with a token, over a price branch whose last commit is `author`'s. `gh` is a stand-in that
 * answers the list with `open` through the step's own filter, writes down what it was asked to do,
 * and `origin` is a repository on disk.
 */
type Open = { number: number; isCrossRepository: boolean }[];

function publishOver(author: string, open: Open) {
  const root = mkdtempSync(join(tmpdir(), "prices-branch-"));
  const dir = join(root, "work");
  const origin = join(root, "origin.git");
  mkdirSync(join(dir, "catalogue/prices"), { recursive: true });
  const git = (email: string, ...args: string[]) =>
    execFileSync("git", ["-c", "user.name=t", "-c", `user.email=${email}`, ...args], {
      cwd: dir,
      encoding: "utf8",
    });
  const commit = (email: string, value: string) => {
    writeFileSync(join(dir, "catalogue/prices/a.json"), value);
    git(email, "add", ".");
    git(email, "commit", "-qm", value, "--no-gpg-sign");
  };
  execFileSync("git", ["init", "-q", "--bare", origin]);
  git(BOT, "init", "-q", "-b", "main");
  git(BOT, "remote", "add", "origin", origin);
  commit(BOT, "1");
  git(BOT, "switch", "-qc", "there");
  commit(author, "2");
  git(BOT, "push", "-q", "origin", "there:prices/refresh");
  git(BOT, "switch", "-q", "main");
  git(BOT, "branch", "-qD", "there");
  writeFileSync(join(dir, "catalogue/prices/a.json"), "3");
  const asked = join(root, "asked");
  writeFileSync(asked, "");
  // The last argument of the list is its filter.
  const gh = `gh() {
    if [ "$1 $2" = "pr list" ]; then jq -r "\${@: -1}" <<< '${JSON.stringify(open)}'
    else echo "$*" >> "${asked}"; fi
  }\n`;
  const run = spawnSync("bash", ["-c", gh + publish.run!], {
    cwd: dir,
    encoding: "utf8",
    env: {
      PATH: process.env.PATH,
      GH_TOKEN: "stand-in",
      REPORT: join(root, "report.md"),
    },
  });
  const there = execFileSync("git", [
    "-C",
    origin,
    "show",
    "prices/refresh:catalogue/prices/a.json",
  ]);
  return { ...run, there: there.toString(), asked: readFileSync(asked, "utf8") };
}

describe("publishing over the price branch", () => {
  const ours = { number: 7, isCrossRepository: false };
  const fork = { number: 9, isCrossRepository: true };

  it("does not overwrite a person's commit, with or without an open pull request", () => {
    for (const [open, named] of [
      [[ours], "prices/refresh (pull request #7) was not overwritten"],
      [[], "prices/refresh was not overwritten"],
    ] as const) {
      const run = publishOver("person@example.com", [...open]);
      expect(run.status).toBe(1);
      expect(run.stdout).toContain(named);
      expect(run.there).toBe("2");
    }
  });

  it("rewrites its own commit and edits its own pull request", () => {
    const run = publishOver(BOT, [ours]);
    expect(run.stderr + run.stdout).not.toContain("::error");
    expect([run.status, run.there]).toEqual([0, "3"]);
    expect(run.asked).toContain("pr edit 7");
  });

  it("leaves a fork's pull request from a branch of the same name alone", () => {
    const alone = publishOver(BOT, [fork]);
    expect([alone.status, alone.there]).toEqual([0, "3"]);
    expect(alone.asked).toContain("pr create");
    expect(alone.asked).not.toContain("pr edit");
    expect(publishOver(BOT, [fork, ours]).asked).toContain("pr edit 7");
  });
});
