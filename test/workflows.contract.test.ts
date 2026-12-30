import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

// A job that holds `id-token: write` can mint an OIDC token for the whole job, and npm's
// trusted publisher accepts it for any `@arkwarden/*` package it is configured for. Any
// process in that job can do the exchange, so the job must not run code it did not need
// to: no dependency install, no build, no repository scripts. Those belong in a job
// without the capability that hands a reviewed tarball over.
//
// The workflow is read as YAML, not as text, so the spelling of the permission (quoted,
// `write-all`, set for the whole workflow) cannot hide it. A job that holds the capability
// is then allowed a short list of actions and commands, and anything else fails: a form of
// "run the project's code" nobody thought of is refused rather than missed.

const workflowsDir = new URL("../.github/workflows/", import.meta.url);

type Step = {
  name?: string;
  uses?: string | undefined;
  run?: string;
  shell?: string;
  with?: Record<string, unknown>;
};
type Job = {
  name: string;
  permissions: unknown;
  uses?: string | undefined;
  environment?: unknown;
  needs?: string | string[] | undefined;
  steps: Step[];
};

function jobsOf(source: string): Job[] {
  const doc = parse(source) as { permissions?: unknown; jobs?: Record<string, Partial<Job>> };
  return Object.entries(doc.jobs ?? {}).map(([name, job]) => ({
    name,
    // a job's own `permissions` replaces the workflow's, it does not add to it
    permissions: job.permissions !== undefined ? job.permissions : doc.permissions,
    uses: job.uses,
    environment: job.environment,
    needs: job.needs,
    steps: job.steps ?? [],
  }));
}

/** `write-all`, or a map that grants `id-token: write` (however the value is quoted). */
function grantsOidc(permissions: unknown): boolean {
  if (permissions === "write-all") return true;
  if (typeof permissions !== "object" || permissions === null) return false;
  return String((permissions as Record<string, unknown>)["id-token"]).toLowerCase() === "write";
}

const holdsOidc = (job: Job) => grantsOidc(job.permissions);

/** What a job that holds the publish capability may use; everything else is refused. */
const ALLOWED_ACTIONS = /^actions\/(checkout|setup-node|download-artifact)@/;
const ALLOWED_COMMANDS = new Set([
  "set",
  "echo",
  "true",
  "cd",
  "exit",
  "cut",
  "tar",
  "sha256sum",
  "basename",
  "[",
  "[[",
  "node",
  "npm",
]);
/** `node` runs an inline program only; `npm` reads and publishes only. */
const ALLOWED_NODE_FIRST = new Set(["-e", "-p", "--version", "-v"]);
const ALLOWED_NPM_FIRST = new Set(["view", "publish", "--version", "-v"]);
const SHELL_KEYWORDS = new Set([
  "if",
  "then",
  "else",
  "elif",
  "fi",
  "do",
  "done",
  "!",
  "for",
  "while",
]);
/** A module an inline `node` program may load: a built-in, or JSON data. */
const ALLOWED_MODULE = /^(?:node:)?(?:fs|path|crypto|os)$|\.json$/;

/** Drop comment lines and join line continuations. */
function scriptText(run: string): string {
  return run
    .split("\n")
    .filter((line) => !/^\s*#/.test(line))
    .join("\n")
    .replace(/\\\n/g, " ");
}

/**
 * The program each simple command in a shell script starts with, with its first argument.
 * Quoted text is data and dropped; a command substitution is a script of its own.
 */
function commandsIn(run: string): { program: string; first: string }[] {
  let text = scriptText(run)
    .replace(/'[^']*'/g, "''")
    .replace(/\$\{[^}]*\}/g, "X")
    // a call in an inline program (`require("x").name`) is not a subshell
    .replace(/(?<=\w)\([^()]*\)/g, "");
  const scripts: string[] = [];
  const substitution = /\$\(([^()]*)\)|`([^`]*)`/;
  for (let match = substitution.exec(text); match; match = substitution.exec(text)) {
    scripts.push(match[1] ?? match[2] ?? "");
    text = text.replace(substitution, "X");
  }
  scripts.push(text.replace(/=\([^()]*\)/g, "=X"));
  const out: { program: string; first: string }[] = [];
  for (const script of scripts) {
    for (const segment of script
      .replace(/"(?:[^"\\]|\\.)*"/g, '""')
      .split(/\n|;|&&|\|\||\||&|\(|\)|\{|\}/)) {
      const words = segment.trim().split(/\s+/).filter(Boolean);
      while (
        words[0] !== undefined &&
        (SHELL_KEYWORDS.has(words[0]) || /^[A-Za-z_]\w*=/.test(words[0]))
      )
        words.shift();
      const [program, first = ""] = words;
      if (program !== undefined) out.push({ program, first });
    }
  }
  return out;
}

/** The modules a script loads with `require(...)`, `import(...)` or `import ... from`. */
function modulesIn(run: string): string[] {
  const text = scriptText(run);
  const specs = [
    ...text.matchAll(/\b(?:require|import)\s*\(\s*(["'`])(.+?)\1/g),
    ...text.matchAll(/\bimport\s+(?:[^;"'`]*?\bfrom\s+)?(["'`])(.+?)\1/g),
  ];
  return specs.map((m) => m[2] ?? "");
}

/** Why a step may not run in a job that holds the capability; empty when it may. */
function refusals(step: Step): string[] {
  const found: string[] = [];
  if (step.uses !== undefined && !ALLOWED_ACTIONS.test(step.uses)) found.push(`uses ${step.uses}`);
  if (step.with && "cache" in step.with) found.push("restores a cache");
  if (step.shell !== undefined) found.push(`shell ${step.shell}`);
  if (step.run === undefined) return found;
  for (const { program, first } of commandsIn(step.run)) {
    if (!ALLOWED_COMMANDS.has(program)) found.push(`runs ${program}`);
    else if (program === "node" && !ALLOWED_NODE_FIRST.has(first)) found.push(`runs node ${first}`);
    else if (program === "npm" && !ALLOWED_NPM_FIRST.has(first)) found.push(`runs npm ${first}`);
  }
  for (const spec of modulesIn(step.run))
    if (!ALLOWED_MODULE.test(spec)) found.push(`loads ${spec}`);
  return found;
}

function refusalsOf(job: Job): string[] {
  const found = job.uses === undefined ? [] : [`calls the workflow ${job.uses}`];
  return [...found, ...job.steps.flatMap(refusals)];
}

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
    "%s uses only the allowed actions and commands: nothing from the repository or its dependencies",
    (_label, job) => {
      expect(refusalsOf(job)).toEqual([]);
    },
  );
});

describe("the check for jobs that hold id-token: write", () => {
  const job = (yaml: string): Job => {
    const [first] = jobsOf(yaml);
    if (!first) throw new Error("no job");
    return first;
  };
  const withStep = (step: string, header = "permissions:\n  id-token: write\n") =>
    job(`jobs:\n  j:\n    ${header.replace(/\n(?=.)/g, "\n    ")}    steps:\n      - ${step}\n`);

  it.each([
    ["permissions:\n      id-token: write\n"],
    ['permissions:\n      id-token: "write"\n'],
    ["permissions:\n      id-token: 'write'\n"],
    ["permissions: write-all\n"],
    ["permissions: {id-token: write}\n"],
  ])("sees the capability in a job spelled %j", (header) => {
    expect(holdsOidc(job(`jobs:\n  j:\n    ${header}    steps: []\n`))).toBe(true);
  });

  it("sees the capability a job inherits from the workflow, and not one it narrows away", () => {
    const inherited = "permissions:\n  id-token: write\njobs:\n  j:\n    steps: []\n";
    expect(holdsOidc(job(inherited))).toBe(true);
    const narrowed = `${inherited.replace("steps: []", "permissions: {}\n    steps: []")}`;
    expect(holdsOidc(job(narrowed))).toBe(false);
  });

  it.each([
    "run: ./scripts/x.sh",
    "run: bash x.sh",
    "run: make build",
    "run: pnpm -r build",
    "run: pnpm --filter x build",
    "run: pnpm --silent run build",
    "run: npm --prefix p run build",
    "run: npm install",
    "run: npx tsc",
    "run: echo ok && pnpm build",
    "run: |\n          set -e\n          x=$(./gen.sh)",
    "run: node -e \"require('./x')\"",
    "run: node -e \"import('./x.js')\"",
    "run: node scripts/x.ts",
    "run: node ./x.js",
    "run: 'FOO=1 make'",
    "uses: ./.github/actions/build",
    "uses: docker://alpine",
    "uses: actions/cache@v4",
    "uses: someone/else@v1",
    "uses: actions/setup-node@v7\n        with:\n          cache: pnpm",
  ])("refuses the step %j", (step) => {
    expect(refusalsOf(withStep(step)).length).toBeGreaterThan(0);
  });

  it.each([
    "uses: actions/checkout@v7",
    "run: sha256sum --check --strict SHA256SUMS",
    "run: node -p \"require('./x/package.json').name\"",
    'run: |\n          set -euo pipefail\n          v="$(npm --version)"\n          npm publish pack/x.tgz --provenance',
  ])("allows the step %j", (step) => {
    expect(refusalsOf(withStep(step))).toEqual([]);
  });
});

describe("release.yml", () => {
  const release = workflows.find(({ file }) => file === "release.yml");
  const jobs = new Map((release?.jobs ?? []).map((job) => [job.name, job]));
  const publish = jobs.get("publish");
  const build = jobs.get("build");
  const scripts = (job: Job | undefined) =>
    (job?.steps ?? []).map((step) => scriptText(step.run ?? "")).join("\n");

  it("builds the tarballs in a job that holds neither id-token nor the npm environment", () => {
    expect(build).toBeDefined();
    expect(build ? holdsOidc(build) : true).toBe(false);
    expect(build?.environment).toBeUndefined();
    expect(scripts(build)).toMatch(/pnpm install --frozen-lockfile --ignore-scripts/);
  });

  it("publishes only what a second build, without id-token, reproduced", () => {
    const rebuild = jobs.get("rebuild");
    expect(rebuild).toBeDefined();
    expect(rebuild ? holdsOidc(rebuild) : true).toBe(false);
    expect(rebuild?.environment).toBeUndefined();
    // a rebuild that ran something else would not be comparable
    const built = (job: Job | undefined) =>
      (job?.steps ?? []).filter((step) => !/^actions\/upload-artifact@/.test(step.uses ?? ""));
    expect(built(rebuild)).toEqual(built(build));
    // it must not be fed by the first build
    expect([rebuild?.needs ?? []].flat()).not.toContain("build");
    expect([publish?.needs ?? []].flat()).toContain("rebuild");
    expect(scripts(publish)).toContain('"$EXPECTED_SUMS_SHA256" != "$REBUILT_SUMS_SHA256"');
  });

  it("publishes only a tarball it was handed, with install scripts off", () => {
    expect(publish).toBeDefined();
    const needs = [publish?.needs ?? []].flat();
    expect(needs).toContain("build");
    expect(scripts(publish)).toMatch(/npm publish\b[^\n]*--ignore-scripts/);
    expect(
      (publish?.steps ?? []).some((step) => /^actions\/download-artifact@/.test(step.uses ?? "")),
    ).toBe(true);
    expect(scripts(publish)).toMatch(/sha256sum --check/);
  });

  it("builds and publishes the commit `resolve` pinned, never the branch HEAD", () => {
    const resolve = jobs.get("resolve");
    expect(resolve).toBeDefined();
    expect(resolve ? holdsOidc(resolve) : true).toBe(false);
    for (const name of ["verify", "build", "rebuild", "publish"]) {
      const job = jobs.get(name);
      expect([job?.needs ?? []].flat(), `${name} waits for resolve`).toContain("resolve");
      const checkouts = (job?.steps ?? []).filter((step) =>
        /^actions\/checkout@/.test(step.uses ?? ""),
      );
      expect(checkouts.length, `${name} checks the repository out`).toBeGreaterThan(0);
      for (const step of checkouts)
        expect(step.with?.ref, `${name} checkout pins the resolved commit`).toBe(
          ["$", "{{ needs.resolve.outputs.sha || github.sha }}"].join(""),
        );
    }
  });

  it("refuses a dispatched ref that is not a release tag on main whose package tags agree", () => {
    const text = scripts(jobs.get("resolve"));
    expect(text).toMatch(/merge-base --is-ancestor/);
    expect(text).toMatch(/refs\/tags\//);
    expect(text).toMatch(/"\$tagged" != "\$sha"/);
  });

  it("stops, rather than falling back to GITHUB_TOKEN, when the release token is empty", () => {
    const text = scripts(jobs.get("release-please"));
    expect(text).toMatch(/-z "\$RELEASE_PLEASE_TOKEN" \]; then[\s\S]*?exit 1/);
    expect(JSON.stringify(jobs.get("release-please")?.steps)).not.toMatch(/secrets\.GITHUB_TOKEN/);
  });

  it("checks the tarball's file list against the released commit's manifest before publishing", () => {
    const text = scripts(publish);
    expect(text).toMatch(/tar -tzf "\$tarball"/);
    expect(text.indexOf("tar -tzf")).toBeLessThan(text.indexOf("npm publish"));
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

// CONTRACTS_READ_TOKEN reads private repositories, and checkout holds it until its post step.
// Dependency code in that job must run in a container, never on the runner.
describe("workflow jobs that hold CONTRACTS_READ_TOKEN", () => {
  const holders = workflows.flatMap(({ file, jobs }) =>
    jobs
      .filter((job) => JSON.stringify(job.steps).includes("secrets.CONTRACTS_READ_TOKEN"))
      .map((job) => [`${file}:${job.name}`, job] as const),
  );

  it("exist, so this check is not vacuous", () => {
    expect(holders.map(([label]) => label)).toContain("ci.yml:contracts");
  });

  it.each(holders)("%s installs and runs nothing on the runner", (_label, job) => {
    for (const step of job.steps) {
      if (step.uses !== undefined) expect(step.uses).toMatch(/^actions\/checkout@[0-9a-f]{40}$/);
      // what `docker run ... sh -c '...'` is given runs inside the container
      const onRunner = scriptText(step.run ?? "").replace(/'[^']*'/g, "''");
      expect(onRunner).not.toMatch(/\b(?:npm|npx|pnpm|yarn|corepack|node|pip)\s/);
    }
  });
});
