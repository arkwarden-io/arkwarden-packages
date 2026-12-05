import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// A job that holds `id-token: write` can mint an OIDC token for the whole job, and npm's
// trusted publisher accepts it for any `@arkwarden/*` package it is configured for. Any
// process in that job can do the exchange, so the job must not run code it did not need
// to: no dependency install, no build, no repository scripts. Those belong in a job
// without the capability that hands a reviewed tarball over.

const workflowsDir = new URL("../.github/workflows/", import.meta.url);

type Job = { name: string; body: string; steps: string[] };

/** Split a workflow's `jobs:` section into its jobs, and each job into its steps. */
function jobsOf(source: string): Job[] {
  const afterJobs = source.split(/^jobs:\s*$/m)[1] ?? "";
  const parts = afterJobs.split(/^ {2}([A-Za-z0-9_-]+):\s*$/m);
  const jobs: Job[] = [];
  for (let i = 1; i < parts.length; i += 2) {
    const body = parts[i + 1] ?? "";
    const steps = (body.split(/^ {4}steps:\s*$/m)[1] ?? "").split(/^ {6}- /m).slice(1);
    jobs.push({ name: parts[i] ?? "", body, steps });
  }
  return jobs;
}

/** Drop comment lines, so a sentence that names `pnpm build` is not read as a command. */
function withoutComments(text: string): string {
  return text
    .split("\n")
    .filter((line) => !/^\s*#/.test(line))
    .join("\n");
}

const holdsOidc = (job: Job) => /^ {6}id-token:\s*write\b/m.test(withoutComments(job.body));

/** Runs repository or dependency code: an install, a build, a script, a package runner. */
const RUNS_PROJECT_CODE =
  /\b(pnpm|npm|yarn|bun)\s+(install|i|ci|add|run|exec|dlx|build|test|pack|rebuild)\b|\bnpx\b|\bnode\s+(?!-e\b|-p\b)\S/;

const workflows = readdirSync(fileURLToPath(workflowsDir))
  .filter((file) => file.endsWith(".yml"))
  .map((file) => ({
    file,
    jobs: jobsOf(readFileSync(new URL(file, workflowsDir), "utf8")),
  }));

describe("workflow jobs that hold id-token: write", () => {
  const holders = workflows.flatMap(({ file, jobs }) =>
    jobs.filter(holdsOidc).map((job) => ({ file, job })),
  );

  it("exist (the release publish job), so these checks are not vacuous", () => {
    expect(holders.map(({ file, job }) => `${file}:${job.name}`)).toContain("release.yml:publish");
  });

  it.each(holders.map(({ file, job }) => [`${file}:${job.name}`, job] as const))(
    "%s installs, builds and runs nothing from the repository or its dependencies",
    (_label, job) => {
      const offending = job.steps
        .map(withoutComments)
        .filter((step) => RUNS_PROJECT_CODE.test(step));
      expect(offending).toEqual([]);
    },
  );

  it.each(holders.map(({ file, job }) => [`${file}:${job.name}`, job] as const))(
    "%s restores no cache",
    (_label, job) => {
      expect(withoutComments(job.body)).not.toMatch(/^\s*cache:/m);
    },
  );
});

describe("release.yml", () => {
  const release = workflows.find(({ file }) => file === "release.yml");
  const jobs = new Map((release?.jobs ?? []).map((job) => [job.name, job]));
  const publish = jobs.get("publish");
  const build = jobs.get("build");

  it("builds the tarballs in a job that holds neither id-token nor the npm environment", () => {
    expect(build).toBeDefined();
    const body = withoutComments(build?.body ?? "");
    expect(body).not.toMatch(/id-token:/);
    expect(body).not.toMatch(/^ {4}environment:/m);
    expect(body).toMatch(/pnpm install --frozen-lockfile --ignore-scripts/);
  });

  it("publishes only a tarball it was handed, with install scripts off", () => {
    expect(publish).toBeDefined();
    const body = withoutComments(publish?.body ?? "");
    expect(body).toMatch(/needs:\s*\[[^\]]*\bbuild\b/);
    expect(body).toMatch(/npm publish\b[^\n]*--ignore-scripts/);
    expect(body).toMatch(/download-artifact@/);
    expect(body).toMatch(/sha256sum --check/);
  });
});

describe("CODEOWNERS", () => {
  const owners = readFileSync(new URL("../.github/CODEOWNERS", import.meta.url), "utf8")
    .split("\n")
    .filter((line) => line.trim() !== "" && !line.trim().startsWith("#"))
    .map((line) => line.trim().split(/\s+/));

  // The `ref == main` guard in release.yml lives in a file a branch author can edit, so the
  // npm environment's branch policy is the real gate; a change to the workflow itself has to
  // be reviewed by a person who can tell the two apart.
  it.each([
    "/.github/workflows/",
    "/docs/RELEASING.md",
    "/pnpm-workspace.yaml",
    "/release-please-config.json",
  ])("assigns an owner to %s", (path) => {
    const entry = owners.find(([pattern]) => pattern === path);
    expect(entry?.slice(1).length ?? 0).toBeGreaterThan(0);
  });
});
