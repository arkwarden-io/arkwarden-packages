import { afterEach, describe, expect, it, vi } from "vitest";
import {
  filterEnv,
  hasCredentialInValue,
  isCredentialPointerName,
  isSensitiveEnvEntry,
  isSensitiveEnvName,
  resolveEnv,
  setEnvAllowlist,
} from "./secrets.ts";

// keys this suite injects into process.env — cleaned up after each test so we
// don't leak state into other tests sharing the worker.
const INJECTED = [
  "GITHUB_WORKSPACE",
  "GITHUB_REPOSITORY",
  "GITHUB_TOKEN",
  "GITHUB_FUTURE_UNKNOWN_VAR",
  "RUNNER_TEMP",
  "ANTHROPIC_API_KEY",
  "MY_CUSTOM_VALUE",
  "INPUT_MODULE_FETCH_TOKEN",
  "INPUT_REGISTRY_TOKEN",
  "ACTIONS_ID_TOKEN_REQUEST_URL",
  "ACTIONS_ID_TOKEN_REQUEST_TOKEN",
  "TF_TOKEN_app_terraform_io",
  "DB_PASS",
  "GPG_PASSPHRASE",
  "REDIS_URL",
  "PLAIN_URL",
  "GITHUB_ENV",
  "GITHUB_PATH",
  "GITHUB_OUTPUT",
  "GITHUB_STEP_SUMMARY",
  "GITHUB_STATE",
];

afterEach(() => {
  vi.unstubAllEnvs();
  for (const k of INJECTED) delete process.env[k];
  // reset any user allowlist set during a test
  setEnvAllowlist("");
});

describe("isSensitiveEnvName", () => {
  it("flags _KEY/_SECRET/_TOKEN/_PASSWORD/_CREDENTIAL suffixes", () => {
    expect(isSensitiveEnvName("ANTHROPIC_API_KEY")).toBe(true);
    expect(isSensitiveEnvName("GITHUB_TOKEN")).toBe(true);
    expect(isSensitiveEnvName("VERCEL_AUTOMATION_BYPASS_SECRET")).toBe(true);
    expect(isSensitiveEnvName("GITHUB_WORKSPACE")).toBe(false);
  });

  it("flags well-known credential variables that no suffix covers", () => {
    for (const name of [
      "AWS_ACCESS_KEY_ID",
      "R2_ACCESS_KEY_ID",
      "GPG_PRIVATE_KEY_BASE64",
      "GCP_SA_KEY_B64",
      "GOOGLE_CREDENTIALS_JSON",
      "GCP_SA_JSON",
      "ORG_GRADLE_PROJECT_mavenCentralPassword",
      "ORG_GRADLE_PROJECT_signingInMemoryKey",
      "BUNDLE_GEMS__CONTRIBSYS__COM",
      "BUNDLE_RUBYGEMS__PKG__GITHUB__COM",
      "NuGetPackageSourceCredentials_internal",
      "POETRY_PYPI_TOKEN_PYPI",
      "SSHPASS",
      "SQLCMDPASSWORD",
      "KUBE_CONFIG",
      "KUBE_CONFIG_DATA",
      "KUBECONFIG_DATA",
      "KUBE_CLIENT_KEY_DATA",
      "VSS_NUGET_EXTERNAL_FEED_ENDPOINTS",
      "ARTIFACTS_CREDENTIALPROVIDER_EXTERNAL_FEED_ENDPOINTS",
      "YARN_NPM_AUTH_IDENT",
    ]) {
      expect(isSensitiveEnvName(name), name).toBe(true);
    }
    for (const name of [
      "BUNDLE_PATH",
      "ORG_GRADLE_PROJECT_version",
      "ACCESS_KEY_ID_ROTATION_DAYS",
      "GIT_ASKPASS",
      "PACKAGE_JSON",
    ]) {
      expect(isSensitiveEnvName(name), name).toBe(false);
    }
  });

  it("flags secret-bearing prefixes the suffix patterns miss", () => {
    // ends in _URL, but with its _TOKEN sibling it mints OIDC tokens
    expect(isSensitiveEnvName("ACTIONS_ID_TOKEN_REQUEST_URL")).toBe(true);
    // terraform per-host registry credential — token is a prefix, not a suffix
    expect(isSensitiveEnvName("TF_TOKEN_app_terraform_io")).toBe(true);
    // can carry an http.<host>.extraheader Basic auth value
    expect(isSensitiveEnvName("GIT_CONFIG_VALUE_0")).toBe(true);
    // the matching key half is not secret-bearing and stays allowed
    expect(isSensitiveEnvName("GIT_CONFIG_KEY_0")).toBe(false);
  });

  it("flags a serialized credential blob — CODEX_AUTH_JSON", () => {
    // Holds an OAuth access + refresh token pair. It ends in _JSON, so none of
    // the original five suffixes matched: it was passed through inheritEnv()
    // into the agent's shell and was never registered for log masking.
    expect(isSensitiveEnvName("CODEX_AUTH_JSON")).toBe(true);
    // a plain JSON-valued config var is NOT a credential and stays allowed
    expect(isSensitiveEnvName("TF_PLAN_JSON")).toBe(false);
  });

  it("flags the plural/alternate spellings of the credential families", () => {
    expect(isSensitiveEnvName("GOOGLE_APPLICATION_CREDENTIALS")).toBe(true);
    expect(isSensitiveEnvName("REGISTRY_PWD")).toBe(true);
    expect(isSensitiveEnvName("SOME_PASSWD")).toBe(true);
    expect(isSensitiveEnvName("VENDOR_APIKEY")).toBe(true);
    expect(isSensitiveEnvName("NPM_PAT")).toBe(true);
    expect(isSensitiveEnvName("PROXY_AUTH")).toBe(true);
  });

  it("flags credential-bearing URLs and bare single-word secret names", () => {
    // userinfo component carries the password
    expect(isSensitiveEnvName("DATABASE_URL")).toBe(true);
    expect(isSensitiveEnvName("PG_CONNECTION_STRING")).toBe(true);
    expect(isSensitiveEnvName("SENTRY_DSN")).toBe(true);
    expect(isSensitiveEnvName("PGPASSWORD")).toBe(true);
    expect(isSensitiveEnvName("TOKEN")).toBe(true);
    // the runner metadata URLs the allowlist depends on must NOT be swept up
    expect(isSensitiveEnvName("GITHUB_API_URL")).toBe(false);
    expect(isSensitiveEnvName("GITHUB_SERVER_URL")).toBe(false);
    expect(isSensitiveEnvName("GITHUB_GRAPHQL_URL")).toBe(false);
  });
});

describe("filterEnv GITHUB_* exact allowlist (fail-closed)", () => {
  it("passes through known runner context vars", () => {
    process.env.GITHUB_WORKSPACE = "/work";
    process.env.GITHUB_REPOSITORY = "arkwarden-io/arkwarden-refactor";
    process.env.RUNNER_TEMP = "/tmp/runner";
    const env = filterEnv();
    expect(env.GITHUB_WORKSPACE).toBe("/work");
    expect(env.GITHUB_REPOSITORY).toBe("arkwarden-io/arkwarden-refactor");
    expect(env.RUNNER_TEMP).toBe("/tmp/runner");
  });

  it("drops an unknown GITHUB_* var that is not in the exact allowlist", () => {
    process.env.GITHUB_FUTURE_UNKNOWN_VAR = "leak-me";
    expect(filterEnv().GITHUB_FUTURE_UNKNOWN_VAR).toBeUndefined();
  });

  it("drops GITHUB_TOKEN even though it shares the GITHUB_ prefix", () => {
    process.env.GITHUB_TOKEN = "ghs_secret";
    expect(filterEnv().GITHUB_TOKEN).toBeUndefined();
  });

  it("drops obviously sensitive vars", () => {
    process.env.ANTHROPIC_API_KEY = "sk-ant-xxx";
    expect(filterEnv().ANTHROPIC_API_KEY).toBeUndefined();
  });

  it("drops arbitrary non-allowlisted vars by default", () => {
    process.env.MY_CUSTOM_VALUE = "x";
    expect(filterEnv().MY_CUSTOM_VALUE).toBeUndefined();
  });

  it("honors an explicit user allowlist opt-in", () => {
    process.env.MY_CUSTOM_VALUE = "x";
    process.env.GITHUB_FUTURE_UNKNOWN_VAR = "y";
    setEnvAllowlist("MY_CUSTOM_VALUE\nGITHUB_FUTURE_UNKNOWN_VAR");
    const env = filterEnv();
    expect(env.MY_CUSTOM_VALUE).toBe("x");
    expect(env.GITHUB_FUTURE_UNKNOWN_VAR).toBe("y");
  });

  it("lets the user allowlist opt a sensitive-named var back in", () => {
    process.env.ANTHROPIC_API_KEY = "sk-ant-xxx";
    setEnvAllowlist("ANTHROPIC_API_KEY");
    expect(filterEnv().ANTHROPIC_API_KEY).toBe("sk-ant-xxx");
  });

  it("passes through the safe toolchain prefixes", () => {
    vi.stubEnv("JAVA_HOME_21_X64", "/opt/java");
    vi.stubEnv("GOROOT_1_27_X64", "/opt/go");
    const env = filterEnv();
    expect(env.JAVA_HOME_21_X64).toBe("/opt/java");
    expect(env.GOROOT_1_27_X64).toBe("/opt/go");
  });

  it("passes the runner's own RUNNER_* variables and no other", () => {
    vi.stubEnv("RUNNER_TOOL_CACHE", "/opt/hostedtoolcache");
    vi.stubEnv("RUNNER_OS", "Linux");
    vi.stubEnv("RUNNER_DEPLOY", "anything");
    const env = filterEnv();
    expect(env.RUNNER_TOOL_CACHE).toBe("/opt/hostedtoolcache");
    expect(env.RUNNER_OS).toBe("Linux");
    expect(env.RUNNER_DEPLOY).toBeUndefined();
    setEnvAllowlist("RUNNER_DEPLOY");
    expect(filterEnv().RUNNER_DEPLOY).toBe("anything");
  });

  it("passes the shared object store a runner's checkout borrows from", () => {
    process.env.GIT_ALTERNATE_OBJECT_DIRECTORIES = "/mnt/shared/objects";
    expect(filterEnv().GIT_ALTERNATE_OBJECT_DIRECTORIES).toBe("/mnt/shared/objects");
  });

  it("still drops the git variables that can carry config or a credential", () => {
    process.env.GIT_CONFIG_VALUE_0 = "Authorization: Basic abc";
    process.env.GIT_ASKPASS = "/tmp/askpass";
    process.env.GIT_DIR = "/elsewhere/.git";
    const env = filterEnv();
    expect(env.GIT_CONFIG_VALUE_0).toBeUndefined();
    expect(env.GIT_ASKPASS).toBeUndefined();
    expect(env.GIT_DIR).toBeUndefined();
  });
});

describe("resolveEnv", () => {
  it("passes non-secret vars through for 'inherit', including ones restricted would drop", () => {
    process.env.MY_CUSTOM_VALUE = "x";
    process.env.GITHUB_FUTURE_UNKNOWN_VAR = "y";
    const env = resolveEnv("inherit");
    // inherit's purpose: widen the surface beyond the restricted allowlist
    expect(env.MY_CUSTOM_VALUE).toBe("x");
    expect(env.GITHUB_FUTURE_UNKNOWN_VAR).toBe("y");
    expect(filterEnv().MY_CUSTOM_VALUE).toBeUndefined();
  });

  it("still denies secrets for 'inherit' — no shell mode exposes a credential", () => {
    process.env.ANTHROPIC_API_KEY = "sk-ant-xxx";
    process.env.INPUT_MODULE_FETCH_TOKEN = "ghp_secret";
    process.env.INPUT_REGISTRY_TOKEN = "reg_secret";
    process.env.GITHUB_TOKEN = "ghs_secret";
    process.env.ACTIONS_ID_TOKEN_REQUEST_URL = "https://oidc.example";
    process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN = "oidc_secret";
    process.env.TF_TOKEN_app_terraform_io = "tfr_secret";
    const env = resolveEnv("inherit");
    expect(env.ANTHROPIC_API_KEY).toBeUndefined();
    expect(env.INPUT_MODULE_FETCH_TOKEN).toBeUndefined();
    expect(env.INPUT_REGISTRY_TOKEN).toBeUndefined();
    expect(env.GITHUB_TOKEN).toBeUndefined();
    expect(env.ACTIONS_ID_TOKEN_REQUEST_URL).toBeUndefined();
    expect(env.ACTIONS_ID_TOKEN_REQUEST_TOKEN).toBeUndefined();
    expect(env.TF_TOKEN_app_terraform_io).toBeUndefined();
  });

  it("lets the user allowlist opt a var back in under 'inherit'", () => {
    process.env.ANTHROPIC_API_KEY = "sk-ant-xxx";
    setEnvAllowlist("ANTHROPIC_API_KEY");
    expect(resolveEnv("inherit").ANTHROPIC_API_KEY).toBe("sk-ant-xxx");
  });

  it("filters for 'restricted' and for the undefined default", () => {
    process.env.ANTHROPIC_API_KEY = "sk-ant-xxx";
    expect(resolveEnv("restricted").ANTHROPIC_API_KEY).toBeUndefined();
    expect(resolveEnv(undefined).ANTHROPIC_API_KEY).toBeUndefined();
  });

  it("merges a custom env object over the restricted base", () => {
    process.env.ANTHROPIC_API_KEY = "sk-ant-xxx";
    process.env.GITHUB_WORKSPACE = "/work";
    const env = resolveEnv({ EXTRA_VAR: "1" });
    expect(env.EXTRA_VAR).toBe("1");
    expect(env.GITHUB_WORKSPACE).toBe("/work"); // restricted base survives
    expect(env.ANTHROPIC_API_KEY).toBeUndefined(); // secrets still filtered
  });
});

describe("secret names the first list missed", () => {
  it("flags short passwords, passphrases, webhooks, auth blobs and session values", () => {
    for (const name of [
      "DB_PASS",
      "SMTP_PASS",
      "GPG_PASSPHRASE",
      "SLACK_WEBHOOK_URL",
      "TEAMS_WEBHOOK",
      "DOCKER_AUTH_CONFIG",
      "STORAGE_SAS",
      "LOGIN_COOKIE",
      "AUTH_SESSION",
      "SSH_AUTH_SOCK",
      "KUBECONFIG",
      "NETRC",
    ]) {
      expect(isSensitiveEnvName(name), name).toBe(true);
    }
  });

  it("does not sweep up names that merely contain those words", () => {
    for (const name of [
      "PASSTHROUGH",
      "BYPASS_CACHE",
      "XDG_SESSION_ID",
      "COOKIE_JAR_DIR",
      "PATH",
    ]) {
      expect(isSensitiveEnvName(name), name).toBe(false);
    }
  });

  it("treats a URL with a password in its userinfo as sensitive whatever it is called", () => {
    // an empty username still carries a password
    expect(hasCredentialInValue("redis://:hunter2@cache:6379")).toBe(true);
    expect(hasCredentialInValue("https://:pw@h")).toBe(true);
    // a prefixed scheme, which `new URL` reads as an opaque path
    expect(hasCredentialInValue("jdbc:postgresql://app:s3cret@db.example.com/x")).toBe(true);
    expect(hasCredentialInValue("jdbc:postgresql://:s3cret@db/x")).toBe(true);
    expect(hasCredentialInValue("git+https://u:p@host/x.git")).toBe(true);
    // no scheme at all
    expect(hasCredentialInValue("user:pass@host:5432")).toBe(true);
    expect(hasCredentialInValue("  svc:pw@host  ")).toBe(true);
    // an empty password is not a password
    expect(hasCredentialInValue("https://user:@host")).toBe(false);
    expect(hasCredentialInValue("jdbc:postgresql://db.example.com:5432/x")).toBe(false);
    expect(hasCredentialInValue("name@example.com")).toBe(false);
    expect(hasCredentialInValue("mongodb://app:s3cret@db.example.com/x")).toBe(true);
    expect(hasCredentialInValue("https://deploy:S3cretPassw0rd@proxy.example.com:3128")).toBe(true);
    expect(hasCredentialInValue("https://api.github.com")).toBe(false);
    expect(hasCredentialInValue("https://user@host.example.com/x")).toBe(false);
    expect(hasCredentialInValue("plain value with a:b@c in it")).toBe(false);
    expect(isSensitiveEnvEntry("REDIS_URL", "redis://u:p@h")).toBe(true);
    expect(isSensitiveEnvEntry("REDIS_URL", "redis://h")).toBe(false);
  });

  it("filterEnv and the inherit mode drop them, and the allowlist can still opt one in", () => {
    process.env.DB_PASS = "pw";
    process.env.GPG_PASSPHRASE = "phrase";
    process.env.REDIS_URL = "redis://u:p@h:6379";
    process.env.PLAIN_URL = "https://example.com";
    expect(filterEnv().DB_PASS).toBeUndefined();
    const inherited = resolveEnv("inherit");
    expect(inherited.DB_PASS).toBeUndefined();
    expect(inherited.GPG_PASSPHRASE).toBeUndefined();
    expect(inherited.REDIS_URL).toBeUndefined();
    expect(inherited.PLAIN_URL).toBe("https://example.com");
    setEnvAllowlist("DB_PASS");
    expect(filterEnv().DB_PASS).toBe("pw");
  });
});

describe("credential names without a `_` before the secret word", () => {
  const NAMES = [
    "AWS_BEARER_TOKEN_BEDROCK",
    "SYSTEM_ACCESSTOKEN",
    "SOME_AUTHTOKEN",
    "VENDOR_APITOKEN",
    "SERVICE_TOKENS",
    "SERVICE_KEYS",
    "SERVICE_SECRETS",
    "SERVICE_PASSWORDS",
    "INPUT_ACCESS-TOKEN",
  ];

  it("flags them by name", () => {
    for (const name of NAMES) expect(isSensitiveEnvName(name), name).toBe(true);
  });

  it("keeps them out of filterEnv and the inherit mode", () => {
    for (const name of NAMES) process.env[name] = "dummy-value-123456";
    const filtered = filterEnv();
    const inherited = resolveEnv("inherit");
    for (const name of NAMES) {
      expect(filtered[name], name).toBeUndefined();
      expect(inherited[name], name).toBeUndefined();
    }
    for (const name of NAMES) delete process.env[name];
  });

  it("does not sweep up names that merely end in similar letters", () => {
    for (const name of ["TOKENIZER", "MONKEYS", "KEYBOARD", "TURKEYS", "CI_RUN_KEY_ID"]) {
      expect(isSensitiveEnvName(name), name).toBe(false);
    }
  });
});

describe("the runner's command files are not passed to children", () => {
  const FILES = [
    "GITHUB_ENV",
    "GITHUB_PATH",
    "GITHUB_OUTPUT",
    "GITHUB_STATE",
    "GITHUB_STEP_SUMMARY",
  ];

  it("drops all five in inherit mode, where nothing else would", () => {
    for (const name of FILES) process.env[name] = "/runner/file_commands/x";
    process.env.MY_CUSTOM_VALUE = "kept";
    const inherited = resolveEnv("inherit");
    for (const name of FILES) expect(inherited[name], name).toBeUndefined();
    expect(inherited.MY_CUSTOM_VALUE).toBe("kept");
  });

  it("lets the allowlist opt one in, in inherit mode too", () => {
    process.env.GITHUB_OUTPUT = "/runner/out";
    process.env.GITHUB_ENV = "/runner/env";
    setEnvAllowlist("GITHUB_OUTPUT");
    const inherited = resolveEnv("inherit");
    expect(inherited.GITHUB_OUTPUT).toBe("/runner/out");
    expect(inherited.GITHUB_ENV).toBeUndefined();
  });

  it("drops GITHUB_ENV, GITHUB_PATH, GITHUB_OUTPUT and GITHUB_STEP_SUMMARY by default", () => {
    for (const name of ["GITHUB_ENV", "GITHUB_PATH", "GITHUB_OUTPUT", "GITHUB_STEP_SUMMARY"]) {
      process.env[name] = "/runner/file_commands/x";
      expect(filterEnv()[name], name).toBeUndefined();
    }
  });

  it("lets a host opt one in through the allowlist", () => {
    process.env.GITHUB_STEP_SUMMARY = "/runner/summary";
    setEnvAllowlist("GITHUB_STEP_SUMMARY");
    expect(filterEnv().GITHUB_STEP_SUMMARY).toBe("/runner/summary");
  });
});

describe("names and values the first two passes still missed", () => {
  it("reads a hyphen in a name as the separator the patterns want", () => {
    for (const name of [
      "INPUT_GITHUB-TOKEN",
      "INPUT_ANTHROPIC-API-KEY",
      "input_db-password",
      "INPUT_SIGNING-KEY",
    ]) {
      expect(isSensitiveEnvName(name), name).toBe(true);
    }
  });

  it("flags SECRET_KEY_BASE and the plural bare names", () => {
    for (const name of ["SECRET_KEY_BASE", "TOKENS", "SECRETS"]) {
      expect(isSensitiveEnvName(name), name).toBe(true);
    }
  });

  it("still passes names that merely contain a credential word", () => {
    for (const name of ["INPUT_NODE-VERSION", "INPUT_FETCH-DEPTH", "KEY_ID", "DB_PASSWORD_FILE"]) {
      expect(isSensitiveEnvName(name), name).toBe(false);
    }
  });

  it("flags a token that is the whole userinfo, and a credential in a query string", () => {
    for (const value of [
      "https://abcdefghijklmnop1234567890@dev.azure.com/org",
      "jdbc:postgresql://h/db?user=u&password=pw",
      "https://h/p?token=abc123",
      "https://x.blob.core.windows.net/c?sv=1&sig=abc%2Fdef",
    ]) {
      expect(hasCredentialInValue(value), value).toBe(true);
    }
  });

  it("does not flag a plain user name or a harmless query", () => {
    for (const value of [
      "ssh://git@github.com/o/r",
      "https://deploy-bot-account-xx@host/x",
      "https://h/p?page=2&tokens_used=5",
      "https://h/p?signature_version=2",
    ]) {
      expect(hasCredentialInValue(value), value).toBe(false);
    }
  });
});

describe("variables that point at a credential or an ambient cloud identity", () => {
  const POINTERS = [
    "AWS_WEB_IDENTITY_TOKEN_FILE",
    "AWS_ROLE_ARN",
    "AWS_SHARED_CREDENTIALS_FILE",
    "AWS_CONTAINER_CREDENTIALS_RELATIVE_URI",
    "AWS_CONTAINER_CREDENTIALS_FULL_URI",
    "AWS_CONTAINER_AUTHORIZATION_TOKEN_FILE",
    "AZURE_FEDERATED_TOKEN_FILE",
    "ARM_OIDC_TOKEN_FILE_PATH",
    "ARM_CLIENT_CERTIFICATE_PATH",
    "AZURE_CLIENT_CERTIFICATE_PATH",
    "CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE",
    "GOOGLE_GHA_CREDS_PATH",
    "GCP_SA_KEY_JSON",
    "VAULT_SECRET_ID",
    "CI_JOB_JWT_V2",
    "CI_JOB_JWT",
    "DOCKER_CONFIG",
    "NPM_CONFIG_USERCONFIG",
    "KUBE_CONFIG_PATH",
    "AZURE_CONFIG_DIR",
    "CLOUDSDK_CONFIG",
    "SOME_SERVICE_KEY_FILE",
    "GOOGLE_CLOUD_KEYFILE_JSON",
    "ARM_CLIENT_CERTIFICATE",
    "AWS_CONFIG_FILE",
    "REGISTRY_AUTH_FILE",
    "HELM_REGISTRY_CONFIG",
    "SYSTEM_OIDCREQUESTURI",
  ];

  it("names every one of them", () => {
    for (const name of POINTERS) {
      expect(isCredentialPointerName(name), name).toBe(true);
      expect(isCredentialPointerName(name.toLowerCase()), name.toLowerCase()).toBe(true);
    }
  });

  it("does not sweep up toolchain variables that merely look similar", () => {
    for (const name of [
      "SSL_CERT_FILE",
      "NODE_EXTRA_CA_CERTS",
      "AWS_REGION",
      "AWS_PROFILE",
      "AWS_ACCESS_KEY_ID",
      "ARM_CLIENT_ID",
      "GOOGLE_CLOUD_PROJECT",
      "GITHUB_WORKSPACE",
      "RUNNER_TEMP",
      "KUBECTL_VERSION",
      "AZURE_SUBSCRIPTION_ID",
      "NPM_CONFIG_CACHE",
      "JWT_ISSUER_URL",
    ]) {
      expect(isCredentialPointerName(name), name).toBe(false);
    }
  });

  it("keeps all of them out of the inherit mode and the restricted mode, and the allowlist opts one back in", () => {
    for (const name of POINTERS) process.env[name] = "/run/secrets/x";
    try {
      const inherited = resolveEnv("inherit");
      const restricted = resolveEnv("restricted");
      for (const name of POINTERS) {
        expect(inherited[name], `inherit ${name}`).toBeUndefined();
        expect(restricted[name], `restricted ${name}`).toBeUndefined();
      }
      setEnvAllowlist("AWS_ROLE_ARN");
      expect(resolveEnv("inherit").AWS_ROLE_ARN).toBe("/run/secrets/x");
      expect(resolveEnv("inherit").AWS_WEB_IDENTITY_TOKEN_FILE).toBeUndefined();
    } finally {
      for (const name of POINTERS) delete process.env[name];
    }
  });

  it("does not mask them as secret values: a path is not a secret, and masking it blanks it in every log", () => {
    expect(isSensitiveEnvName("AWS_WEB_IDENTITY_TOKEN_FILE")).toBe(false);
    expect(isSensitiveEnvName("GOOGLE_GHA_CREDS_PATH")).toBe(false);
  });
});

describe("filterEnv Azure Pipelines and GitLab CI exact allowlists (fail-closed)", () => {
  const AZURE_DEVOPS_CONTEXT: Record<string, string> = {
    TF_BUILD: "True",
    AGENT_TEMPDIRECTORY: "/agent/_work/_temp",
    BUILD_BUILDID: "42",
    BUILD_BUILDNUMBER: "20261212.1",
    BUILD_REASON: "PullRequest",
    BUILD_REPOSITORY_ID: "3f1c2a",
    BUILD_REPOSITORY_NAME: "infra",
    BUILD_REPOSITORY_PROVIDER: "TfsGit",
    BUILD_REQUESTEDFOR: "Jane Doe",
    BUILD_SOURCEBRANCH: "refs/pull/7/merge",
    BUILD_SOURCESDIRECTORY: "/agent/_work/1/s",
    BUILD_SOURCEVERSION: "a".repeat(40),
    SYSTEM_COLLECTIONURI: "https://dev.azure.com/org/",
    SYSTEM_JOBATTEMPT: "1",
    SYSTEM_PULLREQUEST_ISFORK: "False",
    SYSTEM_PULLREQUEST_PULLREQUESTID: "7",
    SYSTEM_PULLREQUEST_SOURCEBRANCH: "refs/heads/feature",
    SYSTEM_PULLREQUEST_SOURCECOMMITID: "b".repeat(40),
    SYSTEM_PULLREQUEST_TARGETBRANCH: "refs/heads/main",
    SYSTEM_TEAMPROJECT: "platform",
    SYSTEM_TEAMPROJECTID: "9d8e7f",
  };
  const GITLAB_CONTEXT: Record<string, string> = {
    GITLAB_CI: "true",
    GITLAB_USER_LOGIN: "jane",
    CI_API_V4_URL: "https://gitlab.com/api/v4",
    CI_COMMIT_REF_NAME: "feature",
    CI_COMMIT_SHA: "c".repeat(40),
    CI_COMMIT_TAG: "v1.0.0",
    CI_EXTERNAL_PULL_REQUEST_IID: "3",
    CI_EXTERNAL_PULL_REQUEST_TARGET_BRANCH_NAME: "main",
    CI_JOB_ID: "1001",
    CI_JOB_URL: "https://gitlab.com/group/infra/-/jobs/1001",
    CI_MERGE_REQUEST_EVENT_TYPE: "merged_result",
    CI_MERGE_REQUEST_IID: "5",
    CI_MERGE_REQUEST_PROJECT_ID: "77",
    CI_MERGE_REQUEST_SOURCE_BRANCH_NAME: "feature",
    CI_MERGE_REQUEST_SOURCE_BRANCH_SHA: "d".repeat(40),
    CI_MERGE_REQUEST_SOURCE_PROJECT_ID: "77",
    CI_MERGE_REQUEST_TARGET_BRANCH_NAME: "main",
    CI_PIPELINE_ID: "500",
    CI_PIPELINE_IID: "12",
    CI_PIPELINE_SOURCE: "merge_request_event",
    CI_PROJECT_DIR: "/builds/group/infra",
    CI_PROJECT_ID: "77",
    CI_PROJECT_PATH: "group/infra",
    CI_SERVER: "yes",
    CI_SERVER_URL: "https://gitlab.com",
  };
  const SECRETS: Record<string, string> = {
    SYSTEM_ACCESSTOKEN: "ado_job_token",
    CI_JOB_TOKEN: "glcbt-job-token",
    CI_JOB_JWT_V2: "eyJ.job.jwt",
    CI_REGISTRY_PASSWORD: "registry-password",
    EXAMPLE_GITLAB_TOKEN: "glpat-service-account",
  };
  const UNKNOWN: Record<string, string> = {
    SYSTEM_FUTURE_UNKNOWN_VAR: "leak-me",
    BUILD_FUTURE_UNKNOWN_VAR: "leak-me",
    AGENT_FUTURE_UNKNOWN_VAR: "leak-me",
    CI_FUTURE_UNKNOWN_VAR: "leak-me",
    GITLAB_FUTURE_UNKNOWN_VAR: "leak-me",
  };
  const ALL = { ...AZURE_DEVOPS_CONTEXT, ...GITLAB_CONTEXT, ...SECRETS, ...UNKNOWN };

  afterEach(() => {
    for (const k of Object.keys(ALL)) delete process.env[k];
  });

  it("passes the Azure Pipelines context a host reads, TF_BUILD included", () => {
    Object.assign(process.env, AZURE_DEVOPS_CONTEXT);
    const env = filterEnv();
    for (const [k, v] of Object.entries(AZURE_DEVOPS_CONTEXT)) expect(env[k], k).toBe(v);
  });

  it("passes the GitLab CI context a host reads", () => {
    Object.assign(process.env, GITLAB_CONTEXT);
    const env = filterEnv();
    for (const [k, v] of Object.entries(GITLAB_CONTEXT)) expect(env[k], k).toBe(v);
  });

  it("drops the job tokens and other credentials in both modes, as it drops GITHUB_TOKEN", () => {
    Object.assign(process.env, SECRETS);
    // the job's ID token is a credential pointer, not a masked secret; both are dropped
    for (const k of Object.keys(SECRETS)) {
      expect(isSensitiveEnvName(k) || isCredentialPointerName(k), k).toBe(true);
    }
    const restricted = filterEnv();
    const inherited = resolveEnv("inherit");
    for (const k of Object.keys(SECRETS)) {
      expect(restricted[k], k).toBeUndefined();
      expect(inherited[k], k).toBeUndefined();
    }
  });

  it("drops an unknown variable in the SYSTEM_, BUILD_, AGENT_, CI_ and GITLAB_ families", () => {
    Object.assign(process.env, UNKNOWN);
    const env = filterEnv();
    for (const k of Object.keys(UNKNOWN)) expect(env[k], k).toBeUndefined();
  });

  it("lets a host opt a job token in through the allowlist", () => {
    process.env.SYSTEM_ACCESSTOKEN = "ado_job_token";
    process.env.CI_JOB_TOKEN = "glcbt-job-token";
    setEnvAllowlist("SYSTEM_ACCESSTOKEN\nCI_JOB_TOKEN");
    const env = filterEnv();
    expect(env.SYSTEM_ACCESSTOKEN).toBe("ado_job_token");
    expect(env.CI_JOB_TOKEN).toBe("glcbt-job-token");
  });

  it("still drops a context variable whose value carries a credential", () => {
    process.env.SYSTEM_COLLECTIONURI = "https://user:pat-secret@dev.azure.com/org/";
    process.env.CI_SERVER_URL = "https://oauth2:glpat-secret@gitlab.com";
    const env = filterEnv();
    expect(env.SYSTEM_COLLECTIONURI).toBeUndefined();
    expect(env.CI_SERVER_URL).toBeUndefined();
  });
});
