/**
 * Secret detection and env filtering utilities
 *
 * subprocess env filtering: default-deny allowlist model.
 * only vars in the safe set or user allowlist are passed to child processes.
 *
 * log redaction: SENSITIVE_PATTERNS are used to identify secret values
 * for redaction in logs and GHA masking (independent of subprocess filtering).
 */

// --- log redaction (unchanged, independent of subprocess filtering) ---

// patterns for sensitive env var names (used by normalizeEnv)
const SENSITIVE_PATTERNS = [
  /_KEY$/i,
  /_SECRET$/i,
  /_TOKEN$/i,
  /_PASSWORD$/i,
  /_CREDENTIAL$/i,
  // Plural / alternate spellings of the same families. `AWS_CREDENTIALS`,
  // `GOOGLE_APPLICATION_CREDENTIALS`, `*_PASSWD`, `*_PWD`, `*_APIKEY` and
  // `*_PAT` (personal access token) are all as sensitive as the singular forms
  // the original five caught, and were passing straight through `inheritEnv()`.
  /_CREDENTIALS$/i,
  /_PASSWD$/i,
  /_PWD$/i,
  /_APIKEY$/i,
  /_PAT$/i,
  // A serialized credential blob. `CODEX_AUTH_JSON` (the Codex CLI `auth.json`,
  // carrying an OAuth access + refresh token pair) is the motivating case: it
  // ends in `_JSON`, so none of the suffixes above matched it. That meant it was
  // never `core.setSecret`-masked by `normalizeEnv`, never registered for
  // sink-independent redaction, and — worst — survived `inheritEnv()` into the
  // agent's bash under `shell: "enabled"`, defeating the three on-disk layers
  // (tmpfs overlay, managed-settings deny, external_directory deny) that exist
  // precisely to keep that file away from the agent.
  /_AUTH_JSON$/i,
  /_AUTH$/i,
  // Connection strings embed a password in the userinfo component.
  /_CONNECTION_STRING$/i,
  /^DATABASE_URL$/i,
  // A Sentry DSN is a write credential for the project's ingest endpoint.
  /_DSN$/i,
  // Further spellings of the same families that ordinary tooling uses: a short password
  // (`DB_PASS`, `SMTP_PASS`), a passphrase (`GPG_PASSPHRASE`), a webhook URL, which is
  // itself the credential for posting to a channel (`SLACK_WEBHOOK_URL`), a registry auth
  // blob (`DOCKER_AUTH_CONFIG`), an Azure SAS token, and a session or cookie value.
  /_PASS$/i,
  /_PASSPHRASE$/i,
  /_WEBHOOK$/i,
  /_WEBHOOK_URL$/i,
  /_AUTH_CONFIG$/i,
  /_SAS$/i,
  /_COOKIE$/i,
  /_SESSION$/i,
  // Plural spellings of the first families (`API_TOKENS`, `SIGNING_KEYS`).
  /_TOKENS$/i,
  /_KEYS$/i,
  /_SECRETS$/i,
  /_PASSWORDS$/i,
  // Compound words with no `_` before the secret word: Azure DevOps' job token
  // `SYSTEM_ACCESSTOKEN`, `*_AUTHTOKEN`, `*_APITOKEN`.
  /(?:ACCESS|AUTH|API)TOKEN$/i,
  // the key id of an access key pair (`AWS_ACCESS_KEY_ID` and its S3-compatible cousins)
  /_ACCESS_KEY_ID$/i,
  // a secret or key file passed as its content: base64, or a service account's JSON
  /_(?:KEY|SECRET|TOKEN|PASSWORD|CREDENTIALS)_(?:BASE64|B64)$/i,
  /_(?:SERVICE_ACCOUNT|SA|CREDENTIALS|CREDS)_JSON$/i,
  // Gradle reads these as project properties, which are camel case (`mavenCentralPassword`)
  /^ORG_GRADLE_PROJECT_.*(?:PASSWORD|TOKEN|SECRET|KEY)$/i,
];

// secret-bearing names the suffix patterns miss, because the credential sits in
// the middle or the var is a host-suffixed family:
// - ACTIONS_ID_TOKEN_REQUEST_URL ends in _URL, but with its sibling _TOKEN it
//   mints OIDC tokens, so the pair is treated as one credential.
// - TF_TOKEN_<host> is Terraform's per-host registry credential.
// - GIT_CONFIG_VALUE_<n> can carry an http.<host>.extraheader Basic auth value.
// - AWS_BEARER_TOKEN_<service> is an AWS API key (`AWS_BEARER_TOKEN_BEDROCK`); the service
//   name comes last, so the `_TOKEN` suffix never matches.
const SENSITIVE_ENV_PREFIXES = [
  "ACTIONS_ID_TOKEN_REQUEST_",
  "TF_TOKEN_",
  "GIT_CONFIG_VALUE_",
  "AWS_BEARER_TOKEN_",
  // per-registry credential families: the registry's name comes last
  "BUNDLE_GEMS__",
  "BUNDLE_RUBYGEMS__",
  "NUGETPACKAGESOURCECREDENTIALS_",
  "POETRY_PYPI_TOKEN_",
];

// Bare, un-suffixed names that ARE the credential. The suffix patterns above all
// require a `_` separator, so a single-word var carrying a password slipped
// through: `PGPASSWORD`, `MYSQL_PWD` (caught by _PWD$), `NPM_CONFIG__AUTH`,
// `PASSWORD`, `TOKEN`. Exact matches only — no prefix/substring test — so this
// can never accidentally deny a legitimate toolchain var.
const SENSITIVE_ENV_NAMES = new Set([
  "PGPASSWORD",
  "PGPASSFILE",
  "MYSQL_PWD",
  "NPM_CONFIG__AUTH",
  "NPM_CONFIG__AUTHTOKEN",
  "PASSWORD",
  "PASSWD",
  "SECRET",
  "SECRETS",
  "SECRET_KEY_BASE",
  "TOKEN",
  "TOKENS",
  "APIKEY",
  "CREDENTIALS",
  "SSHPASS",
  "SQLCMDPASSWORD",
  // a kubeconfig or its client key as content (`KUBECONFIG`, a path, is below)
  "KUBE_CONFIG",
  "KUBE_CONFIG_DATA",
  "KUBECONFIG_DATA",
  "KUBE_CLIENT_KEY_DATA",
  // JSON holding the feed tokens of the NuGet credential providers
  "VSS_NUGET_EXTERNAL_FEED_ENDPOINTS",
  "ARTIFACTS_CREDENTIALPROVIDER_EXTERNAL_FEED_ENDPOINTS",
  "YARN_NPM_AUTH_IDENT",
  // not secrets themselves, but each one is the way to a credential: the ssh agent socket
  // signs as the user, and the other two name files that hold logins.
  "SSH_AUTH_SOCK",
  "KUBECONFIG",
  "NETRC",
]);

// A password in a URL's userinfo: a connection string or proxy URL whose NAME says nothing
// (`REDIS_URL`, `MONGODB_URI`, `HTTPS_PROXY`) but whose value carries one. A value is checked
// two ways. `new URL()` handles the well-formed cases, including an empty username
// (`https://:pw@h`). The pattern covers what it cannot: a scheme with a prefix (`jdbc:`,
// `git+https:`), and a bare `user:password@host` with no scheme. The username may be empty
// in both, and every run is bounded because this reads arbitrary environment values.
const AUTHORITY_WITH_PASSWORD = /(?:^|[^A-Za-z0-9])\/\/[^\s:@/]{0,256}:[^\s@/]{1,4096}@/;
const BARE_USERINFO = /^[^\s:@/]{1,256}:[^\s@/]{1,4096}@[^\s@/]+/;
// A credential in the query string (`jdbc:postgresql://h/db?user=u&password=pw`).
const CREDENTIAL_QUERY_PARAM =
  /[?&;](?:password|passwd|pwd|secret|token|access[_-]?token|api[_-]?key|access[_-]?key|client[_-]?secret|sig)=[^&\s;]{1,4096}/i;
// A token written as the whole userinfo (`https://<pat>@dev.azure.com`): a long run of token
// characters with a digit in it. A user name such as `git` or `deploy-bot` is not one.
const USERINFO_TOKEN = /^[A-Za-z0-9_-]{20,}$/;

/** Whether the VALUE is a URL with a password in its userinfo, whatever the variable is called. */
export function hasCredentialInValue(value: string): boolean {
  const trimmed = value.trim();
  if (CREDENTIAL_QUERY_PARAM.test(trimmed)) return true;
  if (!trimmed.includes("@")) return false;
  try {
    const url = new URL(trimmed);
    if (url.password !== "") return true;
    if (USERINFO_TOKEN.test(url.username) && /\d/.test(url.username)) return true;
  } catch {
    // not a URL `new URL` accepts; the patterns below cover the other forms
  }
  return AUTHORITY_WITH_PASSWORD.test(trimmed) || BARE_USERINFO.test(trimmed);
}

/** Whether an environment entry is secret-bearing by its name OR by what its value holds. */
export function isSensitiveEnvEntry(key: string, value: string): boolean {
  return isSensitiveEnvName(key) || hasCredentialInValue(value);
}

export function isSensitiveEnvName(key: string): boolean {
  // The runner keeps a hyphen in an action input's name (`INPUT_GITHUB-TOKEN`), and every
  // pattern here wants an underscore, so read a hyphen as one.
  const name = key.replace(/-/g, "_");
  const upper = name.toUpperCase();
  if (SENSITIVE_ENV_NAMES.has(upper)) return true;
  if (SENSITIVE_ENV_PREFIXES.some((p) => upper.startsWith(p))) return true;
  return SENSITIVE_PATTERNS.some((p) => p.test(name));
}

// --- credential pointers ---

// Variables that are not secrets themselves but name one: a file holding a token or key, an
// endpoint that mints credentials, or the identity a cloud SDK assumes without being given a
// secret. Passed to a child they hand it the runner's cloud identity (an SDK given
// `AWS_WEB_IDENTITY_TOKEN_FILE` plus `AWS_ROLE_ARN` needs no key), so a command that is only
// meant to build or test inherits the ability to act as the runner. They are kept apart from
// the patterns above on purpose: those also decide what is MASKED in logs, and masking a file
// path would blank it everywhere it is printed. A value is never inspected, so a harmless path
// in one of these names is dropped too; the allowlist opts it back in.
const CREDENTIAL_POINTER_PATTERNS = [
  // a file holding a token or key: AWS_WEB_IDENTITY_TOKEN_FILE, AZURE_FEDERATED_TOKEN_FILE,
  // ARM_OIDC_TOKEN_FILE_PATH, AWS_CONTAINER_AUTHORIZATION_TOKEN_FILE, *_KEY_FILE, *_KEYFILE,
  // and the key's own content, GOOGLE_CLOUD_KEYFILE_JSON
  /_TOKEN_FILE(?:_PATH)?$/i,
  /_KEY_?FILE(?:_JSON)?$/i,
  /_KEY_PATH$/i,
  // a credentials file: AWS_SHARED_CREDENTIALS_FILE, GOOGLE_GHA_CREDS_PATH, *_CREDENTIALS_PATH,
  // CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE
  /_CREDENTIALS?_(?:FILE|PATH)$/i,
  /_CREDS_(?:FILE|PATH)$/i,
  /_CREDENTIAL_FILE_OVERRIDE$/i,
  // a registry login file: REGISTRY_AUTH_FILE (podman, skopeo)
  /_AUTH_FILE$/i,
  // a client certificate with its private key: ARM_CLIENT_CERTIFICATE_PATH, and the same
  // certificate as base64 content, ARM_CLIENT_CERTIFICATE
  /_CERTIFICATE_PATH$/i,
  /_CLIENT_CERTIFICATE$/i,
  // a serialised key or a job identity token written without a separator before the word
  /_KEY_JSON$/i,
  /_SECRET_ID$/i,
  /_JWT(?:_V\d+)?$/i,
];

const CREDENTIAL_POINTER_PREFIXES = [
  // AWS_CONTAINER_CREDENTIALS_RELATIVE_URI / _FULL_URI, AWS_CONTAINER_AUTHORIZATION_TOKEN
  "AWS_CONTAINER_",
];

const CREDENTIAL_POINTER_NAMES = new Set([
  // the role the web-identity token is exchanged for
  "AWS_ROLE_ARN",
  // the CLI config, which can name a role, an SSO session, a web-identity token file or a
  // `credential_process` command, so it is as much a pointer as the credentials file
  "AWS_CONFIG_FILE",
  // Azure Pipelines' OIDC mint endpoint, the pair of SYSTEM_ACCESSTOKEN as
  // ACTIONS_ID_TOKEN_REQUEST_URL is of its token
  "SYSTEM_OIDCREQUESTURI",
  // a directory that holds a login: docker's config.json, npm's user config
  "DOCKER_CONFIG",
  "HELM_REGISTRY_CONFIG",
  "NPM_CONFIG_USERCONFIG",
  "KUBE_CONFIG_PATH",
  "AZURE_CONFIG_DIR",
  "CLOUDSDK_CONFIG",
]);

/** Whether the variable's NAME points at a credential or an ambient cloud identity. */
export function isCredentialPointerName(key: string): boolean {
  const upper = key.replace(/-/g, "_").toUpperCase();
  if (CREDENTIAL_POINTER_NAMES.has(upper)) return true;
  if (CREDENTIAL_POINTER_PREFIXES.some((p) => upper.startsWith(p))) return true;
  return CREDENTIAL_POINTER_PATTERNS.some((p) => p.test(upper));
}

// --- subprocess env filtering ---

// prefixes whose vars are safe to pass through (toolchain).
const SAFE_ENV_PREFIXES = ["JAVA_HOME_", "GOROOT_"];

// the variables the GitHub Actions runner and its hosted images set themselves. An EXACT list,
// not a `RUNNER_` prefix: a workflow can name its own variable `RUNNER_DEPLOY`, and nothing says
// what it holds. The sandbox launcher needs RUNNER_TEMP to hide the runner's command files.
const SAFE_RUNNER_ENV_NAMES = new Set([
  "RUNNER_ARCH",
  "RUNNER_DEBUG",
  "RUNNER_ENVIRONMENT",
  "RUNNER_NAME",
  "RUNNER_OS",
  "RUNNER_PERFLOG",
  "RUNNER_TEMP",
  "RUNNER_TOOL_CACHE",
  "RUNNER_TRACKING_ID",
  "RUNNER_USER",
  "RUNNER_WORKSPACE",
]);

// GITHUB_* is an EXACT allowlist rather than a prefix: the set of context vars
// the runner injects is well-known and closed, so listing them explicitly fails
// closed on any unknown/future GITHUB_* var (e.g. a sensitive one that doesn't
// end in _TOKEN/_KEY/_SECRET and would otherwise slip through the prefix).
// GITHUB_ENV, GITHUB_PATH, GITHUB_OUTPUT and GITHUB_STEP_SUMMARY are absent too: each is a
// FILE the runner reads after the step, and a child that appends to the first two sets
// variables and PATH entries for every later step in the job. A host that wants one in a
// child's environment opts in through the allowlist.
// GITHUB_TOKEN/GH_TOKEN are intentionally absent; isSensitiveEnvName() also
// catches them via the _TOKEN suffix. Users can opt any var in via the allowlist.
const SAFE_GITHUB_ENV_NAMES = new Set([
  "GITHUB_ACTION",
  "GITHUB_ACTION_PATH",
  "GITHUB_ACTION_REPOSITORY",
  "GITHUB_ACTIONS",
  "GITHUB_ACTOR",
  "GITHUB_ACTOR_ID",
  "GITHUB_API_URL",
  "GITHUB_BASE_REF",
  "GITHUB_EVENT_NAME",
  "GITHUB_EVENT_PATH",
  "GITHUB_GRAPHQL_URL",
  "GITHUB_HEAD_REF",
  "GITHUB_JOB",
  "GITHUB_REF",
  "GITHUB_REF_NAME",
  "GITHUB_REF_PROTECTED",
  "GITHUB_REF_TYPE",
  "GITHUB_REPOSITORY",
  "GITHUB_REPOSITORY_ID",
  "GITHUB_REPOSITORY_OWNER",
  "GITHUB_REPOSITORY_OWNER_ID",
  "GITHUB_RETENTION_DAYS",
  "GITHUB_RUN_ATTEMPT",
  "GITHUB_RUN_ID",
  "GITHUB_RUN_NUMBER",
  "GITHUB_SERVER_URL",
  "GITHUB_SHA",
  "GITHUB_TRIGGERING_ACTOR",
  "GITHUB_WORKFLOW",
  "GITHUB_WORKFLOW_REF",
  "GITHUB_WORKFLOW_SHA",
  "GITHUB_WORKSPACE",
]);

// The Azure Pipelines agent's context, exact for the same reason as GITHUB_* above: the
// SYSTEM_, BUILD_ and AGENT_ families are large and open, and SYSTEM_ACCESSTOKEN (the job
// token) is one of them. Only the plain values a host reads to find its build, repository,
// pull request and directories are listed. TF_BUILD is the agent's only CI signal (it sets
// no CI), so a child without it would think it runs outside CI. SYSTEM_ACCESSTOKEN is
// intentionally absent and isSensitiveEnvName() also catches it; a host opts it in through
// the allowlist, as it would GITHUB_TOKEN.
const SAFE_AZURE_DEVOPS_ENV_NAMES = new Set([
  "TF_BUILD",
  "AGENT_TEMPDIRECTORY",
  "BUILD_BUILDID",
  "BUILD_BUILDNUMBER",
  "BUILD_REASON",
  "BUILD_REPOSITORY_ID",
  "BUILD_REPOSITORY_NAME",
  "BUILD_REPOSITORY_PROVIDER",
  "BUILD_REQUESTEDFOR",
  "BUILD_SOURCEBRANCH",
  "BUILD_SOURCESDIRECTORY",
  "BUILD_SOURCEVERSION",
  "SYSTEM_COLLECTIONURI",
  "SYSTEM_JOBATTEMPT",
  "SYSTEM_PULLREQUEST_ISFORK",
  "SYSTEM_PULLREQUEST_PULLREQUESTID",
  "SYSTEM_PULLREQUEST_SOURCEBRANCH",
  "SYSTEM_PULLREQUEST_SOURCECOMMITID",
  "SYSTEM_PULLREQUEST_TARGETBRANCH",
  "SYSTEM_TEAMPROJECT",
  "SYSTEM_TEAMPROJECTID",
]);

// GitLab CI's job context, exact for the same reason: CI_* also carries CI_JOB_TOKEN,
// CI_REGISTRY_PASSWORD and the job's ID tokens. Only the plain values a host reads to find
// its server, project, pipeline, job, commit and merge request are listed. CI_JOB_TOKEN and a
// host's own posting token are intentionally absent and isSensitiveEnvName() also catches
// them; a host opts one in through the allowlist.
const SAFE_GITLAB_ENV_NAMES = new Set([
  "GITLAB_CI",
  "GITLAB_USER_LOGIN",
  "CI_API_V4_URL",
  "CI_COMMIT_REF_NAME",
  "CI_COMMIT_SHA",
  "CI_COMMIT_TAG",
  "CI_EXTERNAL_PULL_REQUEST_IID",
  "CI_EXTERNAL_PULL_REQUEST_TARGET_BRANCH_NAME",
  "CI_JOB_ID",
  "CI_JOB_URL",
  "CI_MERGE_REQUEST_EVENT_TYPE",
  "CI_MERGE_REQUEST_IID",
  "CI_MERGE_REQUEST_PROJECT_ID",
  "CI_MERGE_REQUEST_SOURCE_BRANCH_NAME",
  "CI_MERGE_REQUEST_SOURCE_BRANCH_SHA",
  "CI_MERGE_REQUEST_SOURCE_PROJECT_ID",
  "CI_MERGE_REQUEST_TARGET_BRANCH_NAME",
  "CI_PIPELINE_ID",
  "CI_PIPELINE_IID",
  "CI_PIPELINE_SOURCE",
  "CI_PROJECT_DIR",
  "CI_PROJECT_ID",
  "CI_PROJECT_PATH",
  "CI_SERVER",
  "CI_SERVER_URL",
]);

// exact var names safe to pass through (system + runner image toolchain)
const SAFE_ENV_NAMES = new Set([
  // system
  "CI",
  "HOME",
  "LANG",
  "LOGNAME",
  "PATH",
  "SHELL",
  "SHLVL",
  "TERM",
  "TMPDIR",
  "TZ",
  "USER",
  "XDG_CONFIG_HOME",
  "XDG_RUNTIME_DIR",
  "DEBIAN_FRONTEND",
  // a runner whose checkout borrows objects from a shared store names it here; without it
  // git cannot find the repository's own commits and fails with "bad object HEAD". It
  // holds paths to object directories, never a credential.
  "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  // runner image toolchain
  "ACCEPT_EULA",
  "AGENT_TOOLSDIRECTORY",
  "ANDROID_HOME",
  "ANDROID_NDK",
  "ANDROID_NDK_HOME",
  "ANDROID_NDK_LATEST_HOME",
  "ANDROID_NDK_ROOT",
  "ANDROID_SDK_ROOT",
  "ANT_HOME",
  "AZURE_EXTENSION_DIR",
  "BOOTSTRAP_HASKELL_NONINTERACTIVE",
  "CHROME_BIN",
  "CHROMEWEBDRIVER",
  "CONDA",
  "DOTNET_MULTILEVEL_LOOKUP",
  "DOTNET_NOLOGO",
  "DOTNET_SKIP_FIRST_TIME_EXPERIENCE",
  "EDGEWEBDRIVER",
  "GECKOWEBDRIVER",
  "GHCUP_INSTALL_BASE_PREFIX",
  "GRADLE_HOME",
  "JAVA_HOME",
  "HOMEBREW_CLEANUP_PERIODIC_FULL_DAYS",
  "HOMEBREW_NO_AUTO_UPDATE",
  "ImageOS",
  "ImageVersion",
  "NVM_DIR",
  "PIPX_BIN_DIR",
  "PIPX_HOME",
  "PSModulePath",
  "SELENIUM_JAR_PATH",
  "SGX_AESM_ADDR",
  "SWIFT_PATH",
  "VCPKG_INSTALLATION_ROOT",
]);

let _userAllowlist: Set<string> | null = null;

export function setEnvAllowlist(raw: string): void {
  const names = raw
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  _userAllowlist = new Set(names);
}

/**
 * The runner's command files: each names a file the runner reads after the step. A child
 * that appends to GITHUB_ENV or GITHUB_PATH sets variables and PATH entries for every later
 * step, and GITHUB_OUTPUT, GITHUB_STATE and GITHUB_STEP_SUMMARY write step outputs, saved
 * state and the job summary. Denied in every mode unless the host allowlists one by name.
 */
const RUNNER_COMMAND_FILES = new Set([
  "GITHUB_ENV",
  "GITHUB_PATH",
  "GITHUB_OUTPUT",
  "GITHUB_STATE",
  "GITHUB_STEP_SUMMARY",
]);

function isSafeEnvVar(key: string): boolean {
  if (SAFE_ENV_NAMES.has(key)) return true;
  if (SAFE_GITHUB_ENV_NAMES.has(key)) return true;
  if (SAFE_RUNNER_ENV_NAMES.has(key)) return true;
  if (SAFE_AZURE_DEVOPS_ENV_NAMES.has(key)) return true;
  if (SAFE_GITLAB_ENV_NAMES.has(key)) return true;
  return SAFE_ENV_PREFIXES.some((p) => key.startsWith(p));
}

/** filter env vars using default-deny allowlist: safe set + user allowlist */
export function filterEnv(): Record<string, string> {
  const filtered: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined) continue;
    const userAllowed = _userAllowlist?.has(key) ?? false;
    if ((isSensitiveEnvEntry(key, value) || isCredentialPointerName(key)) && !userAllowed) continue;
    if (RUNNER_COMMAND_FILES.has(key) && !userAllowed) continue;
    if (isSafeEnvVar(key) || userAllowed) {
      filtered[key] = value;
    }
  }
  return filtered;
}

/**
 * env for "inherit" mode: everything in process.env EXCEPT secret-bearing names.
 *
 * inherit exists to widen the *command* surface (arbitrary toolchain vars the
 * restricted allowlist can't enumerate), not to hand the agent credentials — so
 * this is a denylist over the full env rather than the restricted allowlist. A
 * specific var can still be opted back in explicitly via the user allowlist.
 *
 * Without this, `shell: "enabled"` would let the agent read INPUT_*_TOKEN, a BYO
 * model key, or the OIDC minting creds straight out of `env`.
 */
function inheritEnv(): Record<string, string> {
  const inherited: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined) continue;
    const userAllowed = _userAllowlist?.has(key) ?? false;
    if ((isSensitiveEnvEntry(key, value) || isCredentialPointerName(key)) && !userAllowed) continue;
    if (RUNNER_COMMAND_FILES.has(key) && !userAllowed) continue;
    inherited[key] = value;
  }
  return inherited;
}

export type EnvMode = "restricted" | "inherit" | Record<string, string>;

/**
 * resolve env mode to actual env object
 * - "restricted" (default): filterEnv() — only safe set + user allowlist
 * - "inherit": full process.env minus secret-bearing names
 * - object: custom env merged with restricted base
 */
export function resolveEnv(mode: EnvMode | undefined): Record<string, string | undefined> {
  if (mode === "inherit") {
    return inheritEnv();
  }
  if (mode === "restricted" || mode === undefined) {
    return filterEnv();
  }
  // custom env object - merge with restricted base
  return { ...filterEnv(), ...mode };
}
