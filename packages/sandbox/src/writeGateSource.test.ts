import { spawnSync } from "node:child_process";
import {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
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

/**
 * Empty, except under mutation testing (`pnpm test:mutation`). Stryker instruments the
 * embedded functions (`globToRegex` and the `pathMatch.ts` helpers), so their
 * `toString()` calls the helpers it defines at the top of each instrumented file, which
 * the emitted text does not carry. These are the same three helpers over the same
 * process-wide namespace, so a mutant is active in the embedded copy exactly when it is
 * active in the imported one, as it would be in a real gate built from mutated code.
 */
function strykerHelpers(source: string): string {
  if (!source.includes("stryMutAct_9fa48(")) return "";
  return `function stryNS_9fa48() { return globalThis.__stryker__ || (globalThis.__stryker__ = {}); }
function stryCov_9fa48(...ids) {
  const ns = stryNS_9fa48();
  const cov = ns.mutantCoverage || (ns.mutantCoverage = { static: {}, perTest: {} });
  const c = ns.currentTestId ? (cov.perTest[ns.currentTestId] ||= {}) : cov.static;
  for (const id of ids) c[id] = (c[id] || 0) + 1;
}
function stryMutAct_9fa48(id) {
  const ns = stryNS_9fa48();
  if (ns.activeMutant !== id) return false;
  if (ns.hitCount !== undefined && ++ns.hitCount > ns.hitLimit) {
    throw new Error("Stryker: Hit count limit reached (" + ns.hitCount + ")");
  }
  return true;
}
`;
}

let work: string;
let repo: string;
let gate: Gate;

beforeAll(async () => {
  work = mkdtempSync(join(tmpdir(), "arkwarden-write-gate-"));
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
    `${strykerHelpers(WRITE_GATE_HELPERS_SOURCE)}${WRITE_GATE_HELPERS_SOURCE}\nexport { refuseWrite, readWritePolicy, repoRelativePath };\n`,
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
    // a file that does not exist yet: an EXISTING `main.tf` reached as `main.TF`
    // resolves to its on-disk name on a case-insensitive filesystem, and is allowed.
    expect(gate.refuseWrite(policy(), "new.TF", repo)).toMatch(/Terraform-only guardrail/);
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
    expect(gate.refuseWrite(policy({ allowed: ["**/*.tf", null] }), "main.tf", repo)).toMatch(
      /Terraform-only guardrail/,
    );
  });

  it("FAILS CLOSED when a deny-list is missing or malformed — refused, never read as empty, never a throw", () => {
    for (const bad of ["prod/**", 42, undefined, null, { 0: "prod/**" }, ["prod/**", null]]) {
      expect(gate.refuseWrite(policy({ protected: bad }), "main.tf", repo), String(bad)).toMatch(
        /protected-paths guardrail.*protected_paths list is malformed/,
      );
      expect(gate.refuseWrite(policy({ vendored: bad }), "main.tf", repo), String(bad)).toMatch(
        /read-only module guardrail.*vendored-module list is malformed/,
      );
    }
    // an EMPTY list is well-formed: nothing is denied, the allow-list decides
    expect(gate.refuseWrite(policy({ protected: [], vendored: [] }), "main.tf", repo)).toBeNull();
  });
});

describe("refuseWrite — a hardlink alias of a file the policy protects", () => {
  it("refuses a write to an allowed-looking name that shares an inode with another path", () => {
    mkdirSync(join(repo, "app"), { recursive: true });
    const alias = join(repo, "app", "alias.tf");
    rmSync(alias, { force: true });
    linkSync(join(repo, "prod", "main.tf"), alias);
    // by name it is an ordinary allowed file, and the protected one is refused as ever
    expect(gate.refuseWrite(policy(), "prod/main.tf", repo)).toMatch(/protected-paths/);
    expect(gate.refuseWrite(policy(), "app/alias.tf", repo)).toMatch(/more than one hard link/);
    rmSync(alias);
    expect(gate.refuseWrite(policy(), "app/alias.tf", repo)).toBeNull();
  });

  it("still allows a new file and a file with a single link", () => {
    expect(gate.refuseWrite(policy(), "modules/net/not-yet.tf", repo)).toBeNull();
    expect(gate.refuseWrite(policy(), "main.tf", repo)).toBeNull();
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

  it("refuses a DANGLING symlink, which realpath cannot tell from a file not created yet", () => {
    // `fix.tf` -> a path outside that does not exist: the write would create it.
    const link = join(repo, "fix.tf");
    try {
      symlinkSync(join(work, "outside", "created-by-write.txt"), link, "file");
    } catch {
      return;
    }
    expect(gate.repoRelativePath("fix.tf", repo)).toBeNull();
    expect(gate.refuseWrite(policy({ protected: [] }), "fix.tf", repo)).toMatch(
      /outside the repository workspace/,
    );
  });

  it("canonicalises a Windows 8.3 short name, so `PRODUC~1/` cannot dodge a `production/**` deny", (ctx) => {
    // The JS realpath leaves `PRODUC~1` as typed; only the native one expands it.
    // Short names exist only on Windows volumes that generate them, so elsewhere
    // the case is unverifiable here rather than falsely green.
    mkdirSync(join(repo, "production"), { recursive: true });
    const short = join(repo, "PRODUC~1");
    if (
      !existsSync(short) ||
      realpathSync.native(short) !== realpathSync.native(join(repo, "production"))
    )
      ctx.skip();
    expect(gate.repoRelativePath("PRODUC~1/new.tf", repo)).toBe("production/new.tf");
    expect(
      gate.refuseWrite(policy({ protected: ["production/**"] }), "PRODUC~1/main.tf", repo),
    ).toMatch(/protected-paths guardrail/);
  });

  it("resolves through the deepest EXISTING ancestor for a file that does not exist yet", () => {
    expect(gate.repoRelativePath("modules/net/brand-new/deep/file.tf", repo)).toBe(
      "modules/net/brand-new/deep/file.tf",
    );
  });
});

describe("refuseWrite — names the matcher used to misread", () => {
  it("refuses a protected path whose name contains a line break", () => {
    for (const name of ["prod/evil\n.tf", "prod/evil\r.tf", "prod/evil\u2028.tf"]) {
      expect(gate.refuseWrite(policy(), name, repo)).toMatch(/control character/);
    }
  });

  it("refuses a NUL or any other control character", () => {
    expect(gate.refuseWrite(policy(), "modules/a\u0000.tf", repo)).toMatch(/control character/);
    expect(gate.refuseWrite(policy(), "modules/a\u007f.tf", repo)).toMatch(/control character/);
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

  it('refuses every write when a mode is set but the root is missing — a restriction that cannot anchor is not "no restriction"', () => {
    const p = join(work, "policy-noroot.json");
    writeFileSync(p, JSON.stringify(policy({ root: "" })));
    expect(gate.readWritePolicy(p)).toMatchObject({ unreadable: true });
    writeFileSync(p, JSON.stringify({ mode: "Remediate", allowed: [] }));
    expect(gate.readWritePolicy(p)).toMatchObject({ unreadable: true });
    writeFileSync(p, JSON.stringify(policy({ root: 7 as unknown as string })));
    expect(gate.readWritePolicy(p)).toMatchObject({ unreadable: true });
  });

  it("returns null for a missing file (the push-time gate stays the backstop)", () => {
    expect(gate.readWritePolicy(join(work, "does-not-exist.json"))).toBeNull();
  });

  it("refuses every write when the file is there but cannot be parsed or read", () => {
    const p = join(work, "policy-bad.json");
    writeFileSync(p, "{not json");
    const unreadable = gate.readWritePolicy(p);
    expect(unreadable).not.toBeNull();
    expect(gate.refuseWrite(unreadable as Policy, "modules/a.tf", repo)).toMatch(
      /cannot be read or parsed/,
    );
    // a directory where the file should be is an unreadable policy, not an absent one
    expect(gate.readWritePolicy(work)).not.toBeNull();
  });

  it("refuses every write for an empty file, which is what a reader sees between a truncate and a write", () => {
    const p = join(work, "policy-empty.json");
    writeFileSync(p, "");
    expect(gate.readWritePolicy(p)).toMatchObject({ unreadable: true });
  });

  it("refuses every write for a symlink, even one that points at a valid policy", () => {
    const real = join(work, "policy-real.json");
    writeFileSync(real, JSON.stringify(policy({ mode: "" })));
    const link = join(work, "policy-link.json");
    symlinkSync(real, link);
    expect(gate.readWritePolicy(link)).toMatchObject({ unreadable: true });
  });

  it("refuses every write for a file with a second link", () => {
    const p = join(work, "policy-hard.json");
    writeFileSync(p, JSON.stringify(policy({ mode: "" })));
    linkSync(p, join(work, "policy-hard-alias.json"));
    expect(gate.readWritePolicy(p)).toMatchObject({ unreadable: true });
  });

  it("refuses every write for a FIFO, without opening it for a blocking read", () => {
    const fifo = join(work, "policy.fifo");
    expect(spawnSync("mkfifo", [fifo]).status).toBe(0);
    // a blocking open would hold this child until the timeout kills it, which reports a signal
    const probe = join(work, "probe.mjs");
    writeFileSync(
      probe,
      `import { readWritePolicy } from ${JSON.stringify(pathToFileURL(join(work, "gate.mjs")).href)};
console.log(JSON.stringify(readWritePolicy(${JSON.stringify(fifo)})));`,
    );
    const result = spawnSync(process.execPath, [probe], { encoding: "utf8", timeout: 15_000 });
    expect(result.signal).toBeNull();
    expect(JSON.parse(result.stdout)).toMatchObject({ unreadable: true });
  });
});

/**
 * The gate carries its own copy of the deny matcher and the path normaliser, because it is a
 * standalone script. These rows pin its verdicts directly, with the expected answer written
 * out: a `prod/**` deny must not read `prodx/`, a deny list ignores case, several globs are
 * tried in turn, and `./prod` and `modules/../prod` are the same directory as `prod`.
 */
describe("refuseWrite — protected-paths verdicts on a fixed table", () => {
  const rows: Array<[path: string, globs: string[], denied: boolean]> = [
    ["prod/main.tf", ["prod/**"], true],
    ["PROD/main.tf", ["prod/**"], true],
    ["Prod/Sub/Main.tf", ["prod/**"], true],
    ["modules/net/vpc.tf", ["prod/**"], false],
    ["modules/../prod/main.tf", ["prod/**"], true],
    ["modules/net/../../prod/main.tf", ["prod/**"], true],
    ["./prod/main.tf", ["prod/**"], true],
    ["a/b/c.tf", ["**/*.tf"], true],
    ["a/b/c.json", ["**/*.tf"], false],
    ["main.tf", ["prod/**", "**/*.tfvars"], false],
    ["env/dev.tfvars", ["prod/**", "**/*.TFVARS"], true],
    [".terraform/modules/x/main.tf", [".terraform/**"], true],
    ["prodx/main.tf", ["prod/**"], false],
    ["prod", ["prod/**"], false],
  ];

  it.each(rows)("%s against %j is denied: %s", (path, globs, denied) => {
    const refusal = gate.refuseWrite(
      { mode: "fix", root: repo, allowed: ["**"], protected: globs, vendored: [] },
      path,
      repo,
    );
    expect(refusal?.includes("protected-paths guardrail") === true).toBe(denied);
  });
});

describe("repoRelativePath — a `..` after a symlink", () => {
  // resolve() folds `dirlink/..` away by name, but an OS open applies the `..` to the
  // directory `dirlink` points at: `dirlink/../x.tf` is a different file from `x.tf`.
  function linkInto(name: string, target: string): boolean {
    try {
      symlinkSync(target, join(repo, name), "dir");
      return true;
    } catch {
      return false; // symlinks need a privilege on some Windows setups
    }
  }

  it("refuses a `..` that climbs out of a link pointing OUTSIDE the checkout", () => {
    mkdirSync(join(work, "outside", "dir"), { recursive: true });
    if (!linkInto("dirlink", join(work, "outside", "dir"))) return;
    // on disk this is work/outside/x.tf
    expect(realpathSync.native(join(repo, "dirlink"))).toBe(
      realpathSync.native(join(work, "outside", "dir")),
    );
    // the lead is real: the OS applies the `..` to the link's target, not to the checkout
    // (a raw string, because join() would fold the `..` away by name)
    expect(realpathSync.native(`${repo}/dirlink/..`)).toBe(
      realpathSync.native(join(work, "outside")),
    );
    expect(gate.repoRelativePath("dirlink/../x.tf", repo)).toBeNull();
    expect(gate.refuseWrite(policy(), "dirlink/../x.tf", repo)).toMatch(
      /outside the repository workspace/,
    );
  });

  it("refuses a `..` that climbs out of a link pointing INSIDE the checkout, where the globs differ", () => {
    // sublink -> modules/net, so `sublink/../x.tf` is modules/x.tf on disk, not x.tf
    if (!linkInto("sublink", join(repo, "modules", "net"))) return;
    expect(gate.repoRelativePath("sublink/../x.tf", repo)).toBeNull();
    expect(
      gate.refuseWrite(policy({ protected: ["modules/**"] }), "sublink/../x.tf", repo),
    ).toMatch(/outside the repository workspace/);
    // the same through an absolute path
    expect(gate.repoRelativePath(`${repo}/sublink/../x.tf`, repo)).toBeNull();
  });

  it("still folds a `..` where no symlink is involved", () => {
    expect(gate.repoRelativePath("modules/net/../vpc.tf", repo)).toBe("modules/vpc.tf");
    expect(gate.repoRelativePath("modules/../main.tf", repo)).toBe("main.tf");
    expect(gate.repoRelativePath(join(repo, "modules", "..", "main.tf"), repo)).toBe("main.tf");
    expect(gate.repoRelativePath("modules/net/./vpc.tf", repo)).toBe("modules/net/vpc.tf");
  });

  it("lets a `..` through a link that climbs back to the same place", () => {
    // sameparent -> modules (inside), `sameparent/net/..` is modules on disk and by name
    if (!linkInto("sameparent", join(repo, "modules"))) return;
    expect(gate.repoRelativePath("sameparent/net/../x.tf", repo)).toBe("modules/x.tf");
  });
});
