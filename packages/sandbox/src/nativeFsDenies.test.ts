import { describe, expect, it } from "vitest";
import {
  GIT_NATIVE_READ_DENY_CLAUDE,
  GIT_NATIVE_READ_DENY_OPENCODE,
  GIT_NATIVE_WRITE_DENY_CLAUDE,
  GIT_NATIVE_WRITE_DENY_OPENCODE,
  harnessPrivateDirDenyClaude,
  harnessTmpdirWriteDenyClaude,
  runnerHomeReadDenyClaude,
  runnerHomeWriteDenyClaude,
  runnerWorkDirWriteDenyClaude,
} from "./nativeFsDenies.ts";

/**
 * The native-FS deny set is the ONLY thing standing between a prompt-injected
 * agent's Read/Write/Edit tools and `.git/config` (`core.hooksPath`, clean/smudge
 * filters, credential.helper — every one an exec vector). It had no test: the
 * engine's harness tests assert the settings file they emit, not that the set
 * itself still covers every surface its comment enumerates. A pattern dropped
 * here would pass every consumer test and reopen the hole. So each surface the
 * module claims to seal is asserted by name.
 */

/** Interpret the OpenCode Wildcard dialect the way its evaluator does: `*` is
 *  regex `.*` (crosses `/`), everything else literal. */
function opencodeMatches(pattern: string, path: string): boolean {
  const re = new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`);
  return re.test(path);
}
function opencodeDenies(rules: Record<string, "deny">, path: string): boolean {
  return Object.keys(rules).some((p) => opencodeMatches(p, path));
}

/** Where a single-`/` rule anchors in this model. Claude resolves `/x` against
 *  the settings source (the settings file's directory, or the project) — never
 *  the filesystem root — so any non-root directory models it faithfully. */
const CLAUDE_SETTINGS_SOURCE = "/settings-source";

/** A filesystem path as Claude matches it: POSIX separators, and a Windows
 *  drive becomes a lower-case leading segment (`C:\Users` → `/c/Users`). */
function claudeMatchPath(path: string): string {
  return path
    .replace(/\\/g, "/")
    .replace(/^([A-Za-z]):/, (_, drive: string) => `/${drive.toLowerCase()}`);
}

/** Interpret Claude's gitignore-style globs: `**` recursive, `*` within a
 *  segment. `//x` is the absolute path `/x`; `/x` is relative to the settings
 *  source; anything else is relative to the working directory, and is matched
 *  against the cwd-relative paths the `.git` cases pass. */
function claudeGlobMatches(rule: string, path: string): boolean {
  const glob = rule.startsWith("//")
    ? rule.slice(1)
    : rule.startsWith("/")
      ? `${CLAUDE_SETTINGS_SOURCE}${rule}`
      : rule;
  const re = new RegExp(
    `^${glob
      .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
      .replace(/\*\*\//g, "(?:.*/)?")
      .replace(/\/\*\*/g, "(?:/.*)?")
      .replace(/\*\*/g, ".*")
      .replace(/(?<![.*])\*(?!\*)/g, "[^/]*")}$`,
  );
  return re.test(claudeMatchPath(path));
}
/** `Tool(pattern)` entries → does any entry for `tool` match `path`? */
function claudeDenies(entries: string[], tool: string, path: string): boolean {
  return entries.some((e) => {
    const m = e.match(/^([A-Za-z]+)\((.*)\)$/);
    return m !== null && m[1] === tool && claudeGlobMatches(m[2]!, path);
  });
}

const EXEC_SURFACES = [
  ".git/config",
  ".git/config.worktree",
  ".git/hooks/pre-push",
  ".git/hooks/pre-commit",
  ".git/info/attributes",
  ".git/modules/vendor/config",
  ".git/modules/vendor/deep/config",
  // the gitfile pointer itself, root and nested
  ".git",
  "modules/net/.git",
  "modules/net/.git/config",
  "modules/net/.git/hooks/post-checkout",
];

const LEGITIMATE_WRITES = [
  "main.tf",
  "modules/net/vpc.tf",
  ".github/workflows/ci.yml",
  ".gitignore",
  "src/.gitkeep",
];

/** configs that can hold credentials: the repo's own, each submodule's, and a nested checkout's */
const GIT_CONFIG_READS = [
  ".git/config",
  ".git/modules/vendor/config",
  ".git/modules/vendor/deep/config",
  "tools/x/.git/config",
  "tools/x/.git/modules/y/config",
  // per-worktree config, root and nested
  ".git/config.worktree",
  "tools/x/.git/config.worktree",
  ".git/modules/vendor/config.worktree",
  // linked worktrees keep their own gitdir config under .git/worktrees
  ".git/worktrees/wt/config",
  ".git/worktrees/wt/config.worktree",
  "tools/x/.git/worktrees/wt/config.worktree",
  // credential stores, root and at depth
  ".git/credentials",
  ".git/credentials.json",
  "tools/x/.git/credentials",
  "tools/x/deep/er/.git/credentials",
  ".git-credentials",
  "tools/x/.git-credentials",
  "tools/x/deep/er/.git/config",
];

/** orientation reads that must keep working */
const READABLE_GIT_PATHS = [
  ".git/HEAD",
  ".git/refs/heads/main",
  ".git/refs/heads/config",
  ".git/hooks/pre-push",
  ".git/info/attributes",
  ".git/modules/vendor/HEAD",
  "src/config",
  "src/credentials",
  "tools/x/.git/HEAD",
  "tools/x/.git/refs/heads/credentials",
  ".git/worktrees/wt/HEAD",
  ".git/worktrees/wt/gitdir",
  ".gitignore",
  "docs/git-credentials.md",
];

describe("OpenCode blanket .git write deny", () => {
  it.each(EXEC_SURFACES)("denies a write to %s", (path) => {
    expect(opencodeDenies(GIT_NATIVE_WRITE_DENY_OPENCODE, path)).toBe(true);
  });

  it.each(LEGITIMATE_WRITES)("still allows a write to %s", (path) => {
    expect(opencodeDenies(GIT_NATIVE_WRITE_DENY_OPENCODE, path)).toBe(false);
  });

  it("is a pure deny map — every value is 'deny', so spreading it after a '*: allow' baseline cannot re-allow", () => {
    expect(Object.values(GIT_NATIVE_WRITE_DENY_OPENCODE).every((v) => v === "deny")).toBe(true);
    expect(Object.keys(GIT_NATIVE_WRITE_DENY_OPENCODE).length).toBeGreaterThanOrEqual(4);
  });
});

describe("OpenCode narrow .git read deny", () => {
  it("denies reading .git/config and NOTHING else under .git — orientation reads must keep working", () => {
    expect(opencodeDenies(GIT_NATIVE_READ_DENY_OPENCODE, ".git/config")).toBe(true);
    for (const legit of READABLE_GIT_PATHS) {
      expect(opencodeDenies(GIT_NATIVE_READ_DENY_OPENCODE, legit)).toBe(false);
    }
  });

  it.each(GIT_CONFIG_READS)("denies reading %s", (path) => {
    expect(opencodeDenies(GIT_NATIVE_READ_DENY_OPENCODE, path)).toBe(true);
  });
});

describe("Claude blanket .git write deny", () => {
  it("names every write-capable tool, MultiEdit and NotebookEdit included", () => {
    const tools = new Set(GIT_NATIVE_WRITE_DENY_CLAUDE.map((e) => e.slice(0, e.indexOf("("))));
    expect([...tools].sort()).toEqual(["Edit", "MultiEdit", "NotebookEdit", "Write"]);
  });

  it.each(EXEC_SURFACES)("denies Edit and Write to %s", (path) => {
    expect(claudeDenies(GIT_NATIVE_WRITE_DENY_CLAUDE, "Edit", path)).toBe(true);
    expect(claudeDenies(GIT_NATIVE_WRITE_DENY_CLAUDE, "Write", path)).toBe(true);
  });

  it.each(LEGITIMATE_WRITES)("still allows Edit and Write to %s", (path) => {
    expect(claudeDenies(GIT_NATIVE_WRITE_DENY_CLAUDE, "Edit", path)).toBe(false);
    expect(claudeDenies(GIT_NATIVE_WRITE_DENY_CLAUDE, "Write", path)).toBe(false);
  });

  it("mirrors the OpenCode set surface-for-surface", () => {
    for (const path of EXEC_SURFACES) {
      expect(claudeDenies(GIT_NATIVE_WRITE_DENY_CLAUDE, "Write", path)).toBe(
        opencodeDenies(GIT_NATIVE_WRITE_DENY_OPENCODE, path),
      );
    }
  });
});

describe("Claude narrow .git/config read deny", () => {
  it("names every read/enumerate tool", () => {
    const tools = new Set(GIT_NATIVE_READ_DENY_CLAUDE.map((e) => e.slice(0, e.indexOf("("))));
    expect([...tools].sort()).toEqual(["Glob", "Grep", "Read"]);
  });

  it.each(GIT_CONFIG_READS)("denies Read, Grep and Glob on %s", (path) => {
    for (const tool of ["Read", "Grep", "Glob"]) {
      expect(claudeDenies(GIT_NATIVE_READ_DENY_CLAUDE, tool, path), tool).toBe(true);
    }
  });

  it.each(READABLE_GIT_PATHS)("still allows reading %s", (path) => {
    expect(claudeDenies(GIT_NATIVE_READ_DENY_CLAUDE, "Read", path)).toBe(false);
  });

  it("mirrors the OpenCode read set surface-for-surface", () => {
    for (const path of [...GIT_CONFIG_READS, ...READABLE_GIT_PATHS]) {
      expect(claudeDenies(GIT_NATIVE_READ_DENY_CLAUDE, "Read", path), path).toBe(
        opencodeDenies(GIT_NATIVE_READ_DENY_OPENCODE, path),
      );
    }
  });
});

describe("harnessTmpdirWriteDenyClaude", () => {
  it("returns nothing when the tmpdir is unknown", () => {
    expect(harnessTmpdirWriteDenyClaude(undefined, "harness-")).toEqual([]);
    expect(harnessTmpdirWriteDenyClaude("", "harness-")).toEqual([]);
  });

  it("protects the harness-owned files under the given prefix under EVERY write-capable tool, incl. the MultiEdit/NotebookEdit variants", () => {
    const entries = harnessTmpdirWriteDenyClaude("/tmp/run-abc", "harness-");
    const tools = new Set(entries.map((e) => e.slice(0, e.indexOf("("))));
    expect([...tools].sort()).toEqual(["Edit", "MultiEdit", "NotebookEdit", "Write"]);
    for (const tool of tools) {
      expect(claudeDenies(entries, tool, "/tmp/run-abc/harness-pretool-gate.mjs")).toBe(true);
      expect(claudeDenies(entries, tool, "/tmp/run-abc/harness-write-policy.json")).toBe(true);
      // the agent's OWN scratch files in the same tmpdir stay writable
      expect(claudeDenies(entries, tool, "/tmp/run-abc/screenshot.png")).toBe(false);
    }
  });

  it("protects only the prefix it is given, so each product passes its own", () => {
    const entries = harnessTmpdirWriteDenyClaude("/tmp/run-abc", "acme-");
    expect(entries).toContain("Edit(//tmp/run-abc/acme-*)");
    expect(claudeDenies(entries, "Write", "/tmp/run-abc/acme-pretool-gate.mjs")).toBe(true);
    expect(claudeDenies(entries, "Write", "/tmp/run-abc/harness-pretool-gate.mjs")).toBe(false);
    expect(harnessTmpdirWriteDenyClaude("/tmp/run-abc", "harness-")).toContain(
      "Edit(//tmp/run-abc/harness-*)",
    );
  });

  it.each(["", "a/b-", "../x", "a*", "a?"])("rejects the unsafe file prefix %j", (prefix) => {
    expect(() => harnessTmpdirWriteDenyClaude("/tmp/run-abc", prefix)).toThrow(/prefix/);
  });

  it("anchors at the filesystem root with `//` — a single `/` would anchor at the settings source", () => {
    const entries = harnessTmpdirWriteDenyClaude("/tmp/run-abc", "harness-");
    expect(entries).toContain("Edit(//tmp/run-abc/harness-*)");
    expect(entries.some((e) => /^[A-Za-z]+\(\/[^/]/.test(e))).toBe(false);
  });

  it("emits the Windows tmpdir in Claude's POSIX form (`//c/...`, lower-case drive), without a doubled trailing separator", () => {
    const entries = harnessTmpdirWriteDenyClaude("C:\\Temp\\run-abc\\", "harness-");
    expect(entries).toContain("Edit(//c/Temp/run-abc/harness-*)");
    expect(entries.some((e) => e.includes("\\"))).toBe(false);
    expect(entries.some((e) => e.includes("//harness"))).toBe(false);
    for (const tool of ["Edit", "Write", "MultiEdit", "NotebookEdit"]) {
      expect(claudeDenies(entries, tool, "C:\\Temp\\run-abc\\harness-pretool-gate.mjs")).toBe(true);
      expect(claudeDenies(entries, tool, "C:\\Temp\\run-abc\\screenshot.png")).toBe(false);
    }
  });
});

describe("runnerHomeWriteDenyClaude", () => {
  it("returns nothing when the runner $HOME is unknown", () => {
    expect(runnerHomeWriteDenyClaude(undefined)).toEqual([]);
    expect(runnerHomeWriteDenyClaude("")).toEqual([]);
  });

  it("keeps native writes out of every file a later workflow step trusts", () => {
    const entries = runnerHomeWriteDenyClaude("/home/runner/");
    const trusted = [
      "/home/runner/.bashrc",
      "/home/runner/.profile",
      "/home/runner/.gitconfig",
      "/home/runner/.config/git/attributes",
      "/home/runner/.ssh/authorized_keys",
      "/home/runner/.aws/credentials",
      "/home/runner/.config/gcloud/application_default_credentials.json",
      "/home/runner/.azure/accessTokens.json",
      "/home/runner/.docker/config.json",
      "/home/runner/.npmrc",
      "/home/runner/.terraformrc",
      "/home/runner/.terraform.d/credentials.tfrc.json",
      // OpenTofu's CLI config under every name it reads (dev_overrides loads an unverified provider)
      "/home/runner/.tofurc",
      "/home/runner/tofu.rc",
      "/home/runner/.tofu.d/plugins/registry.opentofu.org/x/y/1.0.0/linux_amd64/p",
      "/home/runner/.config/opentofu/tofu.rc",
      "/home/runner/.local/share/opentofu/plugins/p",
      "/home/runner/.zshenv",
      "/home/runner/.netrc",
      "/home/runner/.git-credentials",
      "/home/runner/.curlrc",
      "/home/runner/.pypirc",
      "/home/runner/.yarnrc.yml",
      "/home/runner/.m2/settings.xml",
      "/home/runner/.config/gh/hosts.yml",
      "/home/runner/.config/pip/pip.conf",
      "/home/runner/.kube/config",
      "/home/runner/.gradle/init.d/exec.gradle",
      "/home/runner/.cargo/config.toml",
      "/home/runner/.zprofile",
      "/home/runner/.bash_login",
      "/home/runner/.bash_logout",
      "/home/runner/.local/bin/terraform",
      "/home/runner/.gnupg/pubring.kbx",
      "/home/runner/.vault-token",
      "/home/runner/.yarnrc",
      "/home/runner/.config/pnpm/rc",
      "/home/runner/.config/containers/auth.json",
      "/home/runner/.bunfig.toml",
      "/home/runner/.bun/install/global/package.json",
      "/home/runner/.zlogin",
      "/home/runner/.zlogout",
      "/home/runner/.config/fish/config.fish",
      "/home/runner/.config/powershell/Microsoft.PowerShell_profile.ps1",
      "/home/runner/.pip/pip.conf",
      "/home/runner/.wgetrc",
      "/home/runner/.gemrc",
      "/home/runner/.nuget/NuGet/NuGet.Config",
      "/home/runner/.config/NuGet/NuGet.Config",
      "/home/runner/.gem/credentials",
      "/home/runner/.gem/ruby/3.2.0/specifications/x.gemspec",
      "/home/runner/.m2/repository/g/a/1/a-1.jar",
      "/home/runner/.gradle/wrapper/dists/g/bin/gradle",
      "/home/runner/.npm/_npx/abc/node_modules/x/index.js",
      "/home/runner/.yarn/releases/yarn-4.0.0.cjs",
      "/home/runner/.local/share/pnpm/pnpm",
      "/home/runner/.local/lib/python3.12/site-packages/x.pth",
      "/home/runner/go/bin/terraform",
      "/home/runner/go/pkg/mod/x@v1/x.go",
      "/home/runner/.config/gem/gemrc",
      "/home/runner/.local/share/gem/credentials",
      "/home/runner/.local/share/powershell/Modules/x/x.psm1",
    ];
    for (const path of trusted) {
      for (const tool of ["Edit", "Write", "MultiEdit", "NotebookEdit"]) {
        expect(claudeDenies(entries, tool, path), `${tool} ${path}`).toBe(true);
      }
    }
  });

  it("is enumerated, not deny-all: an ordinary file under $HOME stays writable (Claude has no allow carve-out under a broad deny)", () => {
    const entries = runnerHomeWriteDenyClaude("/home/runner");
    expect(claudeDenies(entries, "Write", "/home/runner/work/repo/main.tf")).toBe(false);
    expect(claudeDenies(entries, "Write", "/home/runner/notes.txt")).toBe(false);
  });

  it("emits absolute `//` rules — `Edit(/home/runner/.bashrc)` would anchor at the settings source, not $HOME", () => {
    const entries = runnerHomeWriteDenyClaude("/home/runner");
    expect(entries).toContain("Edit(//home/runner/.bashrc)");
    expect(entries).not.toContain("Edit(/home/runner/.bashrc)");
    expect(claudeDenies(["Edit(/home/runner/.bashrc)"], "Edit", "/home/runner/.bashrc")).toBe(
      false,
    );
  });

  it("does not double up the separator when $HOME already ends in one", () => {
    const entries = runnerHomeWriteDenyClaude("/home/runner/");
    expect(entries.some((e) => e.slice(e.indexOf("(") + 3).includes("//"))).toBe(false);
  });

  it("emits a Windows $HOME in Claude's POSIX form (`//c/...`, lower-case drive)", () => {
    const entries = runnerHomeWriteDenyClaude("C:\\Users\\runneradmin\\");
    expect(entries).toContain("Edit(//c/Users/runneradmin/.gitconfig)");
    expect(claudeDenies(entries, "Edit", "C:\\Users\\runneradmin\\.ssh\\config")).toBe(true);
  });
});

describe("runnerHomeReadDenyClaude", () => {
  it("returns nothing when the runner $HOME is unknown", () => {
    expect(runnerHomeReadDenyClaude(undefined)).toEqual([]);
    expect(runnerHomeReadDenyClaude("")).toEqual([]);
  });

  it("keeps native reads away from private keys and cloud and registry tokens", () => {
    const entries = runnerHomeReadDenyClaude("/home/runner/");
    for (const path of [
      "/home/runner/.ssh/id_ed25519",
      "/home/runner/.ssh/id_rsa",
      "/home/runner/.aws/credentials",
      "/home/runner/.config/gcloud/application_default_credentials.json",
      "/home/runner/.azure/accessTokens.json",
      "/home/runner/.docker/config.json",
      "/home/runner/.config/containers/auth.json",
      "/home/runner/.config/gh/hosts.yml",
      "/home/runner/.kube/config",
      "/home/runner/.npmrc",
      "/home/runner/.netrc",
      "/home/runner/.git-credentials",
      "/home/runner/.vault-token",
      "/home/runner/.terraform.d/credentials.tfrc.json",
    ]) {
      for (const tool of ["Read", "Grep", "Glob"]) {
        expect(claudeDenies(entries, tool, path), `${tool} ${path}`).toBe(true);
      }
    }
  });

  it("covers the credential files that current az, aws, gcloud and the package managers write", () => {
    const entries = runnerHomeReadDenyClaude("/home/runner");
    for (const path of [
      // Azure CLI: MSAL token cache and the service-principal secrets, not only the pre-2.30 file
      "/home/runner/.azure/msal_token_cache.json",
      "/home/runner/.azure/msal_token_cache.bin",
      "/home/runner/.azure/service_principal_entries.json",
      "/home/runner/.azure/azureProfile.json",
      // AWS: cached SSO and assumed-role sessions
      "/home/runner/.aws/sso/cache/0123abcd.json",
      "/home/runner/.aws/cli/cache/9f8e7d.json",
      // gcloud: sqlite stores and per-account legacy credentials
      "/home/runner/.config/gcloud/credentials.db",
      "/home/runner/.config/gcloud/access_tokens.db",
      "/home/runner/.config/gcloud/legacy_credentials/me@example.com/adc.json",
      // package managers and databases
      "/home/runner/.pypirc",
      "/home/runner/.yarnrc.yml",
      "/home/runner/.yarnrc",
      "/home/runner/.cargo/credentials.toml",
      "/home/runner/.cargo/credentials",
      "/home/runner/.m2/settings.xml",
      "/home/runner/.gradle/gradle.properties",
      "/home/runner/.pgpass",
      "/home/runner/.gnupg/private-keys-v1.d/ABCDEF.key",
      "/home/runner/.tofu.d/credentials.tfrc.json",
      "/home/runner/.pip/pip.conf",
      "/home/runner/.wgetrc",
      "/home/runner/.curlrc",
      "/home/runner/.gemrc",
      "/home/runner/.gem/credentials",
      "/home/runner/.config/gem/gemrc",
      "/home/runner/.local/share/gem/credentials",
      "/home/runner/.nuget/NuGet/NuGet.Config",
      "/home/runner/.config/NuGet/NuGet.Config",
    ]) {
      for (const tool of ["Read", "Grep", "Glob"]) {
        expect(claudeDenies(entries, tool, path), `${tool} ${path}`).toBe(true);
      }
    }
  });

  it("leaves files that hold no secret readable, and never denies a write", () => {
    const entries = runnerHomeReadDenyClaude("/home/runner");
    expect(claudeDenies(entries, "Read", "/home/runner/.ssh/known_hosts")).toBe(false);
    expect(claudeDenies(entries, "Read", "/home/runner/.aws/config")).toBe(false);
    expect(claudeDenies(entries, "Read", "/home/runner/work/repo/main.tf")).toBe(false);
    expect(claudeDenies(entries, "Write", "/home/runner/.aws/credentials")).toBe(false);
  });

  it("emits absolute `//` rules, with a Windows $HOME in Claude's POSIX form", () => {
    expect(runnerHomeReadDenyClaude("/home/runner")).toContain("Read(//home/runner/.netrc)");
    expect(runnerHomeReadDenyClaude("C:\\Users\\runneradmin\\")).toContain(
      "Read(//c/Users/runneradmin/.aws/credentials)",
    );
  });
});

describe("runnerWorkDirWriteDenyClaude", () => {
  const TEMP = "/home/runner/work/_temp";

  it("returns nothing when RUNNER_TEMP is unknown", () => {
    expect(runnerWorkDirWriteDenyClaude(undefined)).toEqual([]);
    expect(runnerWorkDirWriteDenyClaude("")).toEqual([]);
  });

  it("keeps native writes out of the runner's file commands, so a step cannot set the env or PATH of the next", () => {
    const entries = runnerWorkDirWriteDenyClaude(TEMP);
    for (const path of [
      `${TEMP}/_runner_file_commands/set_env_7b1c`,
      `${TEMP}/_runner_file_commands/add_path_7b1c`,
      `${TEMP}/_runner_file_commands/set_output_7b1c`,
      `${TEMP}/_runner_file_commands/save_state_7b1c`,
      `${TEMP}/_runner_file_commands/step_summary_7b1c`,
      `${TEMP}/_github_workflow/event.json`,
      `${TEMP}/_github_home/.bashrc`,
    ]) {
      for (const tool of ["Edit", "Write", "MultiEdit", "NotebookEdit"]) {
        expect(claudeDenies(entries, tool, path), `${tool} ${path}`).toBe(true);
      }
    }
  });

  it("keeps native writes out of the action checkouts and tool cache a later step executes", () => {
    const entries = runnerWorkDirWriteDenyClaude(TEMP);
    expect(
      claudeDenies(
        entries,
        "Write",
        "/home/runner/work/_actions/actions/checkout/v4/dist/index.js",
      ),
    ).toBe(true);
    expect(claudeDenies(entries, "Edit", "/home/runner/work/_tool/node/24.0.0/x64/bin/node")).toBe(
      true,
    );
  });

  it("keeps native writes out of a RUNNER_TOOL_CACHE that is not beside `_temp` (hosted runners)", () => {
    const entries = runnerWorkDirWriteDenyClaude(TEMP, "/opt/hostedtoolcache");
    expect(claudeDenies(entries, "Write", "/opt/hostedtoolcache/node/24.0.0/x64/bin/node")).toBe(
      true,
    );
    expect(claudeDenies(entries, "Write", `${TEMP}/_runner_file_commands/set_env_1`)).toBe(true);
    expect(claudeDenies(entries, "Write", "/opt/other/x")).toBe(false);
    expect(runnerWorkDirWriteDenyClaude(undefined, "C:\\hostedtoolcache\\windows")).toContain(
      "Write(//c/hostedtoolcache/windows/**)",
    );
    // a root or a bare drive would deny the in-repo fix too, so it is ignored
    expect(runnerWorkDirWriteDenyClaude(undefined, "/")).toEqual([]);
    expect(runnerWorkDirWriteDenyClaude(undefined, "C:\\")).toEqual([]);
  });

  it("leaves the checkout and the rest of RUNNER_TEMP writable, and never denies a read", () => {
    const entries = runnerWorkDirWriteDenyClaude(TEMP);
    expect(claudeDenies(entries, "Write", "/home/runner/work/repo/repo/main.tf")).toBe(false);
    expect(claudeDenies(entries, "Write", `${TEMP}/scratch.txt`)).toBe(false);
    expect(claudeDenies(entries, "Read", `${TEMP}/_runner_file_commands/set_env_7b1c`)).toBe(false);
  });

  it("only widens to the sibling directories when RUNNER_TEMP is the runner's `_temp`", () => {
    const entries = runnerWorkDirWriteDenyClaude("/tmp/custom-temp");
    expect(claudeDenies(entries, "Write", "/tmp/custom-temp/_runner_file_commands/set_env_1")).toBe(
      true,
    );
    expect(claudeDenies(entries, "Write", "/tmp/_actions/x")).toBe(false);
    expect(entries.some((e) => e.includes("_actions"))).toBe(false);
  });

  it("emits absolute `//` rules, with a Windows path in Claude's POSIX form and no doubled separator", () => {
    expect(runnerWorkDirWriteDenyClaude(`${TEMP}/`)).toContain(
      "Edit(//home/runner/work/_temp/_runner_file_commands/**)",
    );
    const win = runnerWorkDirWriteDenyClaude("D:\\a\\_temp\\");
    expect(win).toContain("Write(//d/a/_temp/_runner_file_commands/**)");
    expect(win).toContain("Write(//d/a/_actions/**)");
    expect(win.some((e) => e.slice(e.indexOf("(") + 3).includes("//"))).toBe(false);
  });
});

describe("harnessPrivateDirDenyClaude", () => {
  it("returns nothing when the tmpdir is unknown, and rejects a prefix that is itself a pattern", () => {
    expect(harnessPrivateDirDenyClaude(undefined, "askpass-")).toEqual([]);
    expect(() => harnessPrivateDirDenyClaude("/tmp/run", "a/b")).toThrow(/invalid harness/);
    expect(() => harnessPrivateDirDenyClaude("/tmp/run", "a*")).toThrow(/invalid harness/);
    expect(() => harnessPrivateDirDenyClaude("/tmp/run", "")).toThrow(/invalid harness/);
  });

  it("keeps every native tool from reading, listing or overwriting what is in the directory", () => {
    const entries = harnessPrivateDirDenyClaude("/tmp/run-abc/", "askpass-");
    for (const path of [
      "/tmp/run-abc/askpass-Xk3f9a",
      "/tmp/run-abc/askpass-Xk3f9a/askpass-0b9d.js",
    ]) {
      for (const tool of ["Read", "Grep", "Glob", "Edit", "Write", "MultiEdit", "NotebookEdit"]) {
        expect(claudeDenies(entries, tool, path), `${tool} ${path}`).toBe(true);
      }
    }
  });

  it("leaves the rest of the tmpdir alone, and anchors at the filesystem root", () => {
    const entries = harnessPrivateDirDenyClaude("/tmp/run-abc", "askpass-");
    expect(claudeDenies(entries, "Read", "/tmp/run-abc/screenshot.png")).toBe(false);
    expect(claudeDenies(entries, "Write", "/tmp/run-abc/notes/askpass.md")).toBe(false);
    expect(entries).toContain("Read(//tmp/run-abc/askpass-*/**)");
  });
});

describe("credential files the shell hides by name", () => {
  const files = [
    "/srv/actions-runner/.runner",
    "/srv/actions-runner/.credentials",
    "/srv/actions-runner/.credentials_rsaparams",
    "/home/runner/work/repo/gha-creds-abc.json",
    "/home/runner/work/repo/application_default_credentials.json",
    "/home/runner/work/repo/git-credentials-1.config",
    "/home/runner/work/repo/sub/.git-credentials",
  ];

  it.each(files)("denies Claude Read, Grep and Glob on %s", (path) => {
    const entries = runnerHomeReadDenyClaude("/home/runner");
    for (const tool of ["Read", "Grep", "Glob"]) {
      expect(claudeDenies(entries, tool, path), tool).toBe(true);
    }
  });

  it.each(files)("denies OpenCode reading %s", (path) => {
    const relative = path.replace(/^\/(home\/runner\/work\/repo|srv)\//, "");
    expect(opencodeDenies(GIT_NATIVE_READ_DENY_OPENCODE, relative)).toBe(true);
  });
});
