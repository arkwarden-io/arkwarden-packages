/**
 * Small typed accessors for process env — read once, in one place, instead of
 * re-implementing the same `process.env.X` guard at every call site.
 *
 * BRAND CONSTANTS ARE PARAMETERS HERE. The action's version of this module read
 * `INFRAWEAVER_TEMP_DIR` directly and hard-coded "must run in infraweaver action
 * context" into its error. Both are now arguments (see {@link requireEnvDir}),
 * so the host supplies its own env-var name and hint and gets a byte-identical
 * message.
 */

/** True when `name` is set to a non-empty string. */
export function hasEnvVar(name: string): boolean {
  const value = process.env[name];
  return typeof value === "string" && value.length > 0;
}

/** The trimmed value of `name`, or undefined when unset/blank. */
export function readEnv(name: string): string | undefined {
  const value = process.env[name]?.trim();
  return value && value.length > 0 ? value : undefined;
}

/**
 * A directory path held in `envVar`, or undefined when unset. Unlike
 * {@link readEnv} this does NOT trim: a path may legitimately end in a space on
 * POSIX, and the value is produced by the host, not by a user typing into YAML.
 */
export function readEnvDir(envVar: string): string | undefined {
  return process.env[envVar] || undefined;
}

/**
 * A directory path held in `envVar`, throwing when it isn't set — the single
 * home for the guard that call sites otherwise re-implement with drifting
 * messages.
 *
 * `context` names the caller (typically a tool name) and `hint` is the
 * host-specific tail of the message, e.g.
 * `requireEnvDir("INFRAWEAVER_TEMP_DIR", { context: "checkout_pr", hint: "must run in infraweaver action context" })`
 * ⇒ `"INFRAWEAVER_TEMP_DIR not set - checkout_pr must run in infraweaver action context"`.
 */
export function requireEnvDir(
  envVar: string,
  options?: { context?: string | undefined; hint?: string | undefined },
): string {
  const dir = readEnvDir(envVar);
  if (!dir) {
    const context = options?.context;
    const hint = options?.hint;
    throw new Error(
      context && hint ? `${envVar} not set - ${context} ${hint}` : `${envVar} not set`,
    );
  }
  return dir;
}

/**
 * The GitHub Actions run context (the `GITHUB_*` env the runner injects), read
 * through one typed accessor instead of `process.env.GITHUB_*` at ~30 sites.
 * Every field is optional — the vars are absent outside a GHA runner (local dev,
 * a stdio server), and callers already treat them as best-effort metadata.
 *
 * This stays in `core` rather than `ci` deliberately: it is a read of ambient
 * process state with no GitHub API, auth, or network involved, and modules that
 * are otherwise CI-agnostic (logging, evidence provenance) want it.
 */
export type GitHubContext = {
  /** `owner/repo`. */
  repository: string | undefined;
  /** the commit SHA under test. */
  sha: string | undefined;
  /** the short branch/tag name (`GITHUB_REF_NAME`). */
  refName: string | undefined;
  /** the full ref (`refs/heads/…`). */
  ref: string | undefined;
  runId: string | undefined;
  runNumber: string | undefined;
  eventName: string | undefined;
  actor: string | undefined;
  workflow: string | undefined;
  serverUrl: string | undefined;
  workspace: string | undefined;
};

export function githubContext(): GitHubContext {
  return {
    repository: readEnv("GITHUB_REPOSITORY"),
    sha: readEnv("GITHUB_SHA"),
    refName: readEnv("GITHUB_REF_NAME"),
    ref: readEnv("GITHUB_REF"),
    runId: readEnv("GITHUB_RUN_ID"),
    runNumber: readEnv("GITHUB_RUN_NUMBER"),
    eventName: readEnv("GITHUB_EVENT_NAME"),
    actor: readEnv("GITHUB_ACTOR"),
    workflow: readEnv("GITHUB_WORKFLOW"),
    serverUrl: readEnv("GITHUB_SERVER_URL"),
    workspace: readEnv("GITHUB_WORKSPACE"),
  };
}
