// Canonical native-FS-tool deny set shared by the OpenCode and Claude harnesses.
//
// The agent's NATIVE FS tools (Read/Write/Edit/Glob/Grep) run in the agent
// process OUTSIDE the bash mount-namespace sandbox (FS_MOUNTS in
// src/mcp/shell.ts), so they need an independent deny — without it a
// prompt-injected agent could plant a git filter or hook via the native edit
// tool, bypassing the shell sandbox entirely. See docs/security-model.md
// "Sandbox isolation" for the layer this sits in.
//
// WRITES are denied across ALL of .git, READS only on the git config files:
//   - nothing legitimately WRITES under .git via native tools — real commits
//     go through the MCP git tools, which run in the action process OUTSIDE
//     this permission gate. so a blanket write-deny is free, and it robustly
//     covers every code-exec surface an enumerated list would miss:
//     .git/config, .git/config.worktree, .git/modules/*/config (all carry the
//     same core.hooksPath / clean+smudge filter / alias / credential.helper
//     exec vectors) plus .git/hooks/* and .git/info/attributes. the deny also
//     covers the `.git` gitfile itself and nested `*/.git` gitfiles (worktree /
//     submodule layouts), whose `gitdir:` pointer is the same exec surface.
//   - READS stay narrow (the repo config and config.worktree, the per-submodule
//     configs under .git/modules, the linked-worktree configs under
//     .git/worktrees, .git/credentials* and .git-credentials), at the root and
//     at any depth, because over-blocking .git reads would break legit native
//     orientation reads (.git/HEAD, refs). ASKPASS keeps live tokens out of
//     .git/config, but older checkouts with submodules keep credentials in
//     .git/modules/*/config, and nested repositories and worktrees carry their
//     own config and credential files.
//
// The two agents express denies differently, so the surfaces are encoded once
// here and formatted per-agent:
//   - OpenCode: worktree-relative patterns under the per-tool `read`/`edit`
//     permission keys (Wildcard dialect: `*` is regex `.*`, matching `/`
//     recursively). The `external_directory` gate can't restrict within-project
//     paths (it short-circuits inside the repo root via Instance.containsPath),
//     and the `grep`/`glob` permissions match the search pattern rather than a
//     filepath — so only `read` and `edit` can path-deny within the project.
//   - Claude: gitignore-style globs (`**` = recursive) per (tool, path) in
//     managed-settings `permissions.deny`.

import { CREDENTIAL_FILE_GLOBS, RUNNER_REGISTRATION_FILES } from "./workspaceCredentials.ts";

/** worktree-relative blanket WRITE deny for the entire `.git` tree, in
 * OpenCode Wildcard dialect (`*` compiles to regex `.*`, matching `/`
 * recursively — see packages/core/src/util/wildcard.ts). spread into the
 * `edit` ruleset after a `"*": "allow"` baseline — `evaluate` is
 * last-match-wins by key order, so the deny keys must follow the wildcard
 * allow.
 *
 * four patterns, because the root-anchored descendants glob only matches
 * paths under a root `.git` *directory* — it misses `.git` when it's a gitfile
 * (worktree / submodule layouts: a regular file whose `gitdir:` line redirects
 * git metadata) and misses nested gitfiles (a `.git` inside a subdirectory).
 * rewriting either pointer is the same code-exec surface (`core.hooksPath`,
 * clean/smudge filters, credential.helper) the blanket deny exists to seal, so
 * we cover the gitfile itself and any nested `.git` too. */
export const GIT_NATIVE_WRITE_DENY_OPENCODE: Record<string, "deny"> = {
  ".git": "deny",
  ".git/*": "deny",
  "*/.git": "deny",
  "*/.git/*": "deny",
};

/** the credential files the shell hides by name: the runner's registration and the workspace ones. */
const HIDDEN_FILE_GLOBS = [...RUNNER_REGISTRATION_FILES, ...CREDENTIAL_FILE_GLOBS];

/** worktree-relative narrow READ deny, in OpenCode Wildcard dialect: the files
 * that can hold a credential (the repo config and `config.worktree`, the
 * submodule configs under `.git/modules`, the linked-worktree configs under
 * `.git/worktrees`, `.git/credentials*` and `.git-credentials`), for the root
 * checkout and, via the `*` prefix, for a nested repository or worktree at any
 * depth. spread into the `read` ruleset after the `"*": "allow"` baseline. */
export const GIT_NATIVE_READ_DENY_OPENCODE: Record<string, "deny"> = {
  ".git/config": "deny",
  ".git/config.worktree": "deny",
  ".git/modules/*/config": "deny",
  ".git/modules/*/config.worktree": "deny",
  ".git/worktrees/*/config": "deny",
  ".git/worktrees/*/config.worktree": "deny",
  ".git/credentials*": "deny",
  ".git-credentials": "deny",
  "*/.git/config": "deny",
  "*/.git/config.worktree": "deny",
  "*/.git/modules/*/config": "deny",
  "*/.git/modules/*/config.worktree": "deny",
  "*/.git/worktrees/*/config": "deny",
  "*/.git/worktrees/*/config.worktree": "deny",
  "*/.git/credentials*": "deny",
  "*/.git-credentials": "deny",
  // and the other credential files the shell hides, at any depth
  ...Object.fromEntries(
    HIDDEN_FILE_GLOBS.flatMap((glob) => [
      [glob, "deny" as const],
      [`*/${glob}`, "deny" as const],
    ]),
  ),
};

/** native FS tools Claude exposes that can read or enumerate files. */
const CLAUDE_READ_TOOLS = ["Read", "Grep", "Glob"] as const;

/** native write-capable tool names as they appear in permission rules: Edit
 * modifies an existing file, Write creates/overwrites one, and MultiEdit /
 * NotebookEdit are the variants the PreToolUse gate also intercepts, so no deny
 * can be dodged via an alternate tool. every write deny uses this one list. */
const CLAUDE_WRITE_TOOLS = ["Edit", "Write", "MultiEdit", "NotebookEdit"] as const;

/** worktree-relative patterns for the narrow READ deny, each at the root and at
 * any depth (`**` also matches zero directories): the repo config and its
 * per-worktree `config.worktree`, the per-submodule configs under
 * `.git/modules`, the linked-worktree configs under `.git/worktrees`, a
 * `.git/credentials*` store, and a `.git-credentials` file. */
const GIT_READ_DENY_PATTERNS = [
  "**/.git/config",
  "**/.git/config.worktree",
  "**/.git/modules/**/config",
  "**/.git/modules/**/config.worktree",
  "**/.git/worktrees/**/config",
  "**/.git/worktrees/**/config.worktree",
  "**/.git/credentials*",
  "**/.git-credentials",
] as const;

/** worktree-relative patterns for the blanket `.git` write deny. `**` is
 * recursive. the exact `.git` entry plus the recursive-prefix gitfile entry
 * cover the gitfile pointer (root + nested) that the root-anchored descendants
 * glob alone misses; the recursive-prefix descendants entry covers nested
 * gitdirs. */
const GIT_WRITE_DENY_PATTERNS = [".git", ".git/**", "**/.git", "**/.git/**"] as const;

/** Claude `permissions.deny` entries for the blanket `.git` WRITE deny across
 * EVERY write-capable native tool — mirrors {@link GIT_NATIVE_WRITE_DENY_OPENCODE}.
 * Write is included so the agent can't PLANT a new hook/config file (e.g.
 * `.git/hooks/pre-push`) that an Edit-only deny would miss. */
export const GIT_NATIVE_WRITE_DENY_CLAUDE: string[] = CLAUDE_WRITE_TOOLS.flatMap((tool) =>
  GIT_WRITE_DENY_PATTERNS.map((pattern) => `${tool}(${pattern})`),
);

/** Claude `permissions.deny` entries for the narrow git-config READ deny, one
 * per read/enumerate tool — mirrors {@link GIT_NATIVE_READ_DENY_OPENCODE}. */
export const GIT_NATIVE_READ_DENY_CLAUDE: string[] = CLAUDE_READ_TOOLS.flatMap((tool) =>
  GIT_READ_DENY_PATTERNS.map((pattern) => `${tool}(${pattern})`),
);

/** An absolute filesystem directory as a Claude permission-rule prefix. A rule
 * path with ONE leading `/` anchors at the settings source (the directory of
 * the settings file, or the project), not the filesystem root — only `//` is
 * absolute. Windows paths are matched in POSIX form with a lower-case drive
 * (`C:\Temp` → `/c/Temp`), so the rule is `//c/Temp`. Trailing separators are
 * dropped so the caller can append `/<target>`. */
function claudeAbsoluteDir(dir: string): string {
  const posix = dir
    .replace(/\\/g, "/")
    .replace(/\/+$/, "")
    .replace(/^([A-Za-z]):/, (_, drive: string) => `/${drive.toLowerCase()}`);
  return `/${posix}`;
}

/** Claude `permissions.deny` entries protecting the harness-owned files in the
 * per-run tmpdir (`<filePrefix>*`: the PreToolUse gate script, the Stop hook
 * script, the write-policy JSON, the flag settings). `filePrefix` is the
 * harness's own file-name prefix, so every product's files get the same
 * protection, and it has no default: a guess would leave a harness whose files
 * carry another prefix unprotected without a sign of it. The tmpdir doubles as the
 * agent's $HOME, so these paths are discoverable; the hook scripts are
 * re-executed by claude-code with the full process env, which makes
 * overwriting one arbitrary command execution outside every other deny. */
export function harnessTmpdirWriteDenyClaude(
  tmpdir: string | undefined,
  filePrefix: string,
): string[] {
  if (!/^[^/\\*?[\]]+$/.test(filePrefix)) {
    throw new Error(`invalid harness file prefix: ${JSON.stringify(filePrefix)}`);
  }
  if (!tmpdir) return [];
  const dir = claudeAbsoluteDir(tmpdir);
  return CLAUDE_WRITE_TOOLS.map((tool) => `${tool}(${dir}/${filePrefix}*)`);
}

/** Claude `permissions.deny` for a private directory a harness keeps under the per-run
 * tmpdir (`<dirPrefix>*`, for example the one the git askpass server writes its scripts to):
 * no read, enumerate or write through any native tool. A script there embeds the port and the
 * live code that fetches an installation token, so reading it is as good as holding the token,
 * and overwriting it is code execution in the host the next time git runs it. Mode 0700 does
 * not help, because the agent is the same user. `dirPrefix` has no default, as for
 * {@link harnessTmpdirWriteDenyClaude}. */
export function harnessPrivateDirDenyClaude(
  tmpdir: string | undefined,
  dirPrefix: string,
): string[] {
  if (!/^[^/\\*?[\]]+$/.test(dirPrefix)) {
    throw new Error(`invalid harness directory prefix: ${JSON.stringify(dirPrefix)}`);
  }
  if (!tmpdir) return [];
  const dir = claudeAbsoluteDir(tmpdir);
  const targets = [`${dir}/${dirPrefix}*`, `${dir}/${dirPrefix}*/**`];
  return [
    ...CLAUDE_READ_TOOLS.flatMap((tool) => targets.map((target) => `${tool}(${target})`)),
    ...CLAUDE_WRITE_TOOLS.flatMap((tool) => targets.map((target) => `${tool}(${target})`)),
  ];
}

/** Out-of-workspace files/dirs (relative to the runner's real $HOME) whose
 * contents a LATER workflow step trusts: shell init, plus VCS / cloud / container
 * / package-manager / Terraform credentials and exec hooks. */
const RUNNER_HOME_WRITE_TARGETS = [
  ".bashrc",
  ".bash_profile",
  ".bash_env",
  ".profile",
  ".zshrc",
  ".zlogin",
  ".zlogout",
  ".config/fish/**",
  ".config/powershell/**",
  ".gitconfig",
  ".config/git/**",
  ".ssh/**",
  ".aws/**",
  ".config/gcloud/**",
  ".azure/**",
  ".docker/**",
  ".npmrc",
  ".terraformrc",
  ".terraform.d/**",
  // OpenTofu reads the same provider_installation / dev_overrides config from its own names
  // (`.tofurc`, `tofu.rc`, `.tofu.d`, and the XDG directories), so denying only the Terraform
  // names leaves the tofu step open: a dev_overrides block loads a provider binary with no
  // version or checksum verification.
  ".tofurc",
  "tofu.rc",
  ".tofu.d/**",
  ".config/opentofu/**",
  ".local/share/opentofu/**",
  ".zshenv",
  ".netrc",
  ".git-credentials",
  ".curlrc",
  ".pypirc",
  ".pip/**",
  ".wgetrc",
  ".gemrc",
  ".nuget/**",
  ".config/NuGet/**",
  // language tool homes hold code a later step runs, not only credentials: deny them whole
  ".gem/**",
  ".config/gem/**",
  ".local/share/gem/**",
  ".local/share/powershell/**",
  ".yarnrc.yml",
  ".m2/**",
  ".config/gh/**",
  ".config/pip/**",
  ".kube/**",
  ".gradle/**",
  ".cargo/**",
  // other shell login/logout scripts, and a user bin dir that is on a default PATH
  ".zprofile",
  ".bash_login",
  ".bash_logout",
  ".local/bin/**",
  // credentials and tool configuration a later step reads
  ".gnupg/**",
  ".vault-token",
  ".yarnrc",
  ".config/pnpm/rc",
  ".config/containers/**",
  ".bunfig.toml",
  ".bun/**",
  ".npm/**",
  ".yarn/**",
  ".local/share/pnpm/**",
  // python user site-packages, where a .pth file runs on every interpreter start
  ".local/lib/**",
  // not `go/**`: a self-hosted checkout can sit under the GOPATH source tree
  "go/bin/**",
  "go/pkg/**",
] as const;

/** Claude `permissions.deny` (every write tool) keeping native file writes out of the
 * out-of-workspace persistence/credential targets above. The agent runs with
 * HOME pointed at a throwaway tmpdir, so the way a poisoned native write reaches a file
 * a later step trusts is an absolute path under the real runner $HOME — which these
 * enumerate — or under the runner's own work directory, which
 * {@link runnerWorkDirWriteDenyClaude} covers. Enumerated rather than deny-all on purpose:
 * Claude's permission model has no allow carve-out under a broad deny (a
 * `Edit(/**)` deny would also block the in-repo fix), and `sandbox.filesystem`
 * governs only Bash — so "deny everything outside the repo" is not expressible
 * for native tools. Returns [] when the runner $HOME is unknown. */
export function runnerHomeWriteDenyClaude(runnerHome: string | undefined): string[] {
  if (!runnerHome) return [];
  const home = claudeAbsoluteDir(runnerHome);
  return RUNNER_HOME_WRITE_TARGETS.flatMap((target) =>
    CLAUDE_WRITE_TOOLS.map((tool) => `${tool}(${home}/${target})`),
  );
}

/** Out-of-workspace files (relative to the runner's real $HOME) that hold a credential
 * a native READ would hand to the model: private keys, cloud and registry tokens. The
 * write list above keeps a later step from trusting a poisoned file; this keeps the agent
 * from reading one. Narrower on purpose: config files that hold no secret
 * (`.aws/config`, `.ssh/config`, `.ssh/known_hosts`) stay readable. Every entry must
 * also be covered for the shell by `homeSealCommands` (seal.ts); a test holds the two together. */
export const RUNNER_HOME_READ_TARGETS = [
  ".ssh/id_*",
  // AWS: the long-lived keys, plus the caches the CLI writes for SSO logins and assumed roles
  // (a cached session token is as good as the keys)
  ".aws/credentials",
  ".aws/sso/cache/**",
  ".aws/cli/cache/**",
  // gcloud: every file in the directory is either a credential store (the sqlite databases,
  // the legacy per-account directories, the ADC file) or a config that is no use to the model.
  // A directory rule, because the files vary with the SDK version and a per-file list ages.
  ".config/gcloud/**",
  // Azure CLI: the MSAL token cache and the service-principal secrets it writes today, the
  // pre-2.30 token file, and the rest of the directory (profile, subscriptions) as one rule.
  ".azure/**",
  ".docker/config.json",
  ".config/containers/auth.json",
  ".config/gh/hosts.yml",
  ".kube/config",
  ".npmrc",
  ".netrc",
  ".git-credentials",
  ".vault-token",
  ".terraform.d/credentials.tfrc.json",
  ".tofu.d/credentials.tfrc.json",
  // package-manager and database credential files, all of which also appear in the write list
  ".pypirc",
  ".yarnrc.yml",
  ".yarnrc",
  ".config/pnpm/rc",
  ".config/pip/pip.conf",
  ".pip/pip.conf",
  ".wgetrc",
  ".curlrc",
  ".gemrc",
  ".gem/credentials",
  ".config/gem/**",
  ".local/share/gem/credentials",
  ".nuget/NuGet/**",
  ".config/NuGet/**",
  ".cargo/credentials",
  ".cargo/credentials.toml",
  ".m2/settings.xml",
  ".m2/settings-security.xml",
  ".gradle/gradle.properties",
  ".bunfig.toml",
  ".pgpass",
  ".gnupg/private-keys-v1.d/**",
  ".gnupg/secring.gpg",
] as const;

/** Claude `permissions.deny` (Read, Grep and Glob) keeping native reads away from the
 * credential files above. The agent runs with HOME pointed at a throwaway tmpdir, so the
 * only way to them is an absolute path under the real runner $HOME. The runner's registration
 * files and the credential files a step leaves behind are denied by name wherever they are,
 * since a runner can be installed anywhere. Returns [] when the runner $HOME is unknown. */
export function runnerHomeReadDenyClaude(runnerHome: string | undefined): string[] {
  if (!runnerHome) return [];
  const home = claudeAbsoluteDir(runnerHome);
  return [
    ...RUNNER_HOME_READ_TARGETS.map((target) => `${home}/${target}`),
    // `//` is the file system root
    ...HIDDEN_FILE_GLOBS.map((glob) => `//**/${glob}`),
  ].flatMap((target) => CLAUDE_READ_TOOLS.map((tool) => `${tool}(${target})`));
}

/** Directory names the runner keeps beside `_temp` (the `_actions` checkouts of every action a
 * workflow uses, and the `_tool` cache) that a later step executes from. */
const RUNNER_WORK_DIR_TARGETS = ["_actions/**", "_tool/**"] as const;

/** Names under `RUNNER_TEMP` that the runner reads back after a step: the file commands
 * (`GITHUB_ENV`, `GITHUB_PATH`, `GITHUB_OUTPUT`, `GITHUB_STATE`, the step summary — each one
 * can poison every later step), the workflow event payload and the container home. */
const RUNNER_TEMP_TARGETS = [
  "_runner_file_commands",
  "_runner_file_commands/**",
  "_github_workflow/**",
  "_github_home/**",
] as const;

/** Claude `permissions.deny` (every write tool) for the runner's own working files, which sit
 * outside the checkout and outside `$HOME` so {@link runnerHomeWriteDenyClaude} does not reach
 * them. `runnerTemp` is the runner's `RUNNER_TEMP` (`.../_temp`): the file commands under it are
 * how a step sets the environment, `PATH` and outputs of every step after it, and its sibling
 * `_actions` and `_tool` directories hold the code those steps run. The siblings are derived
 * from the parent of `runnerTemp` and only when it is named `_temp`, so an unusual layout
 * yields the `runnerTemp` rules alone and never a guessed wider path.
 *
 * `runnerToolCache` is the runner's `RUNNER_TOOL_CACHE`. On GitHub-hosted runners it is not
 * the `_tool` sibling but a directory of its own (`/opt/hostedtoolcache`, `C:\hostedtoolcache\windows`),
 * owned by the runner user, and every `setup-*` action and the steps after it run the
 * toolchains there, so it is denied as a whole when given. Returns [] when both are unknown. */
export function runnerWorkDirWriteDenyClaude(
  runnerTemp: string | undefined,
  runnerToolCache?: string | undefined,
): string[] {
  const targets: string[] = [];
  if (runnerTemp) {
    const temp = claudeAbsoluteDir(runnerTemp);
    for (const target of RUNNER_TEMP_TARGETS) targets.push(`${temp}/${target}`);
    const slash = temp.lastIndexOf("/");
    if (temp.slice(slash + 1) === "_temp" && slash > 0) {
      const work = temp.slice(0, slash);
      for (const target of RUNNER_WORK_DIR_TARGETS) targets.push(`${work}/${target}`);
    }
  }
  if (runnerToolCache) {
    const cache = claudeAbsoluteDir(runnerToolCache);
    // a root or a bare drive would deny every native write, the in-repo fix included
    if (!/^\/{1,2}([a-z])?$/.test(cache)) targets.push(`${cache}/**`);
  }
  return targets.flatMap((target) => CLAUDE_WRITE_TOOLS.map((tool) => `${tool}(${target})`));
}
