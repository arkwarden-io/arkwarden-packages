import { setEnvAllowlist } from "@arkwarden/core/secrets";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type HostCredentialEnv, resetSandboxHost, setSandboxHost } from "./host.ts";
import { isPublishCredentialName, shellEnv } from "./shellEnv.ts";

/** a host's own credential variables, as a model provider's federation would have them */
const HOST_NAMES = [
  "TEST_HOST_FEDERATION_RULE_ID",
  "TEST_HOST_ORGANIZATION_ID",
  "TEST_HOST_IDENTITY_TOKEN_FILE",
  "TEST_HOST_SERVICE_ACCOUNT_ID",
  "TEST_HOST_WORKSPACE_ID",
];

/** a credential document under a name the shared secret patterns do not recognise */
const HOST_DOCUMENT = "TEST_HOST_SERVICE_ACCOUNT_JSON";

/** the credentials as a host names them: its names, a document, and its token file */
const HOST: HostCredentialEnv = {
  names: [...HOST_NAMES, HOST_DOCUMENT],
  pointers: ["TEST_HOST_IDENTITY_TOKEN_FILE"],
};

/** install a host whose own credential variables are `credentialEnv`, in place of any other */
function installHost(credentialEnv: HostCredentialEnv): void {
  resetSandboxHost();
  setSandboxHost({ label: "test-host", tempDir: () => undefined, credentialEnv });
}

beforeEach(() => installHost(HOST));

/** every GitHub and registry credential the shell must never see */
const CREDENTIALS = [
  "GITHUB_TOKEN",
  "GH_TOKEN",
  "GH_ENTERPRISE_TOKEN",
  "GITHUB_PAT",
  // Azure Pipelines and GitLab CI job tokens
  "SYSTEM_ACCESSTOKEN",
  "CI_JOB_TOKEN",
  "NPM_TOKEN",
  "NODE_AUTH_TOKEN",
  "YARN_NPM_AUTH_TOKEN",
  "NPM_CONFIG__AUTH",
  "NPM_CONFIG_//registry.npmjs.org/:_authToken",
  "TWINE_USERNAME",
  "TWINE_PASSWORD",
  "TWINE_REPOSITORY_URL",
  "PYPI_TOKEN",
  "PYPI_API_TOKEN",
  "PYPI_USERNAME",
  "UV_PUBLISH_TOKEN",
  "POETRY_PYPI_TOKEN_PYPI",
  "CARGO_REGISTRY_TOKEN",
  "GEM_HOST_API_KEY",
];

afterEach(() => {
  resetSandboxHost();
  vi.unstubAllEnvs();
  setEnvAllowlist("");
});

function stubAll(): void {
  for (const name of CREDENTIALS) vi.stubEnv(name, "canary-credential-value");
  vi.stubEnv("CI", "true");
  vi.stubEnv("PATH", "/usr/bin");
  vi.stubEnv("GITHUB_REPOSITORY", "org/repo");
  vi.stubEnv("TF_IN_AUTOMATION", "1");
}

describe("shellEnv", () => {
  it("carries no GitHub or registry credential in restricted mode", () => {
    stubAll();
    const env = shellEnv("restricted");
    for (const name of CREDENTIALS) expect(env, name).not.toHaveProperty(name);
    expect(JSON.stringify(env)).not.toContain("canary-credential-value");
    // what the shell needs still gets through
    expect(env.CI).toBe("true");
    expect(env.PATH).toBe("/usr/bin");
    expect(env.GITHUB_REPOSITORY).toBe("org/repo");
  });

  it("carries none in inherit mode either, whatever the name's suffix", () => {
    stubAll();
    const env = shellEnv("inherit");
    for (const name of CREDENTIALS) expect(env, name).not.toHaveProperty(name);
    expect(JSON.stringify(env)).not.toContain("canary-credential-value");
    // inherit keeps ordinary toolchain variables that restricted would not
    expect(env.TF_IN_AUTOMATION).toBe("1");
    expect(env.CI).toBe("true");
  });

  it("carries no host federation variable in either mode, allow-listed or not", () => {
    const names = HOST_NAMES;
    for (const name of names) vi.stubEnv(name, "canary-federation-value");
    vi.stubEnv("TF_IN_AUTOMATION", "1");
    setEnvAllowlist(names.join("\n"));
    for (const mode of ["restricted", "inherit"] as const) {
      const env = shellEnv(mode);
      for (const name of names) expect(env, `${mode} ${name}`).not.toHaveProperty(name);
      expect(JSON.stringify(env)).not.toContain("canary-federation-value");
    }
    expect(shellEnv("inherit").TF_IN_AUTOMATION).toBe("1");
  });

  it("is not undone by the workflow's env allow-list", () => {
    stubAll();
    setEnvAllowlist(CREDENTIALS.join("\n"));
    for (const mode of ["restricted", "inherit"] as const) {
      const env = shellEnv(mode);
      for (const name of CREDENTIALS) expect(env, `${mode} ${name}`).not.toHaveProperty(name);
    }
  });

  it("matches names whole and case-insensitively, and leaves lookalikes alone", () => {
    expect(isPublishCredentialName("github_token")).toBe(true);
    expect(isPublishCredentialName("Twine_Password")).toBe(true);
    expect(isPublishCredentialName("System_AccessToken")).toBe(true);
    expect(isPublishCredentialName("ci_job_token")).toBe(true);
    expect(isPublishCredentialName("CI_JOB_TOKEN_SCOPE")).toBe(false);
    expect(isPublishCredentialName("MY_GITHUB_TOKEN_NAME")).toBe(false);
    expect(isPublishCredentialName("PYPIRC_PATH")).toBe(false);
    expect(isPublishCredentialName("GITHUB_REPOSITORY")).toBe(false);
    expect(isPublishCredentialName("NPM_CONFIG_REGISTRY")).toBe(false);
    expect(isPublishCredentialName("PATH")).toBe(false);
  });
});

describe("shellEnv credential file pointers", () => {
  const POINTERS = [
    "GOOGLE_APPLICATION_CREDENTIALS",
    "GOOGLE_GHA_CREDS_PATH",
    "CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE",
    "AWS_SHARED_CREDENTIALS_FILE",
    "AWS_WEB_IDENTITY_TOKEN_FILE",
    "AZURE_CONFIG_DIR",
    "AZURE_FEDERATED_TOKEN_FILE",
    "KUBECONFIG",
    "DOCKER_CONFIG",
    "NPM_CONFIG_USERCONFIG",
  ];

  it("drops the variables that point at a credential file, even one the workflow allow-listed", () => {
    for (const name of POINTERS) vi.stubEnv(name, "/work/gha-creds-1.json");
    vi.stubEnv("CI", "true");
    vi.stubEnv("PATH", "/usr/bin");
    setEnvAllowlist(POINTERS.join("\n"));
    for (const mode of ["restricted", "inherit"] as const) {
      const env = shellEnv(mode);
      for (const name of POINTERS) expect(env, `${mode} ${name}`).not.toHaveProperty(name);
      expect(env.CI).toBe("true");
    }
  });
});

describe("shellEnv credential documents", () => {
  it("never hands a service-account key the host names to the shell, in either mode", () => {
    vi.stubEnv(HOST_DOCUMENT, '{"private_key":"-----BEGIN PRIVATE KEY-----"}');
    vi.stubEnv("PATH", "/usr/bin");
    for (const mode of ["restricted", "inherit"] as const) {
      expect(shellEnv(mode), mode).not.toHaveProperty(HOST_DOCUMENT);
    }
  });
});

describe("shellEnv, given the host's credential variables", () => {
  const FEDERATION = HOST_NAMES;

  function stubHostVars(names: readonly string[]): void {
    for (const name of names) vi.stubEnv(name, "canary-host-value");
    vi.stubEnv("PATH", "/usr/bin");
    vi.stubEnv("TF_IN_AUTOMATION", "1");
    setEnvAllowlist(names.join("\n"));
  }

  it("throws until a host is set: no environment is made without the host's names", () => {
    resetSandboxHost();
    expect(() => shellEnv("restricted")).toThrow("the sandbox has no host");
    expect(() => shellEnv("inherit")).toThrow("the sandbox has no host");
  });

  it("drops the host's names and pointers in both modes, whatever their case, allow-listed or not", () => {
    stubHostVars(["MY_AGENT_RULE", "MY_AGENT_TOKEN_PATH"]);
    installHost({ names: ["my_agent_rule"], pointers: ["My_Agent_Token_Path"] });
    for (const mode of ["restricted", "inherit"] as const) {
      const got = shellEnv(mode);
      expect(got, mode).not.toHaveProperty("MY_AGENT_RULE");
      expect(got, mode).not.toHaveProperty("MY_AGENT_TOKEN_PATH");
      expect(JSON.stringify(got)).not.toContain("canary-host-value");
      expect(got.PATH).toBe("/usr/bin");
    }
    expect(shellEnv("inherit").TF_IN_AUTOMATION).toBe("1");
  });

  it("keeps what the host does not name: an empty host still drops every generic credential", () => {
    stubAll();
    stubHostVars(["MY_AGENT_RULE"]);
    setEnvAllowlist(
      [
        ...CREDENTIALS,
        "MY_AGENT_RULE",
        "AWS_SHARED_CREDENTIALS_FILE",
        "TF_CLI_CONFIG_FILE",
        "ARM_OIDC_TOKEN_FILE_PATH",
      ].join("\n"),
    );
    vi.stubEnv("AWS_SHARED_CREDENTIALS_FILE", "/work/creds");
    vi.stubEnv("TF_CLI_CONFIG_FILE", "/work/terraformrc");
    vi.stubEnv("ARM_OIDC_TOKEN_FILE_PATH", "/work/oidc-token");
    installHost({ names: [], pointers: [] });
    for (const mode of ["restricted", "inherit"] as const) {
      const got = shellEnv(mode);
      for (const name of CREDENTIALS) expect(got, `${mode} ${name}`).not.toHaveProperty(name);
      for (const pointer of [
        "AWS_SHARED_CREDENTIALS_FILE",
        "TF_CLI_CONFIG_FILE",
        "ARM_OIDC_TOKEN_FILE_PATH",
      ]) {
        expect(got, `${mode} ${pointer}`).not.toHaveProperty(pointer);
      }
      // a variable only the host knows is a credential is the host's to name
      expect(got.MY_AGENT_RULE, mode).toBe("canary-host-value");
    }
  });

  it("drops a host pointer that is not in `names`, and a name that is not a pointer", () => {
    stubHostVars(["ONLY_A_NAME", "ONLY_A_POINTER"]);
    installHost({ names: ["ONLY_A_NAME"], pointers: ["ONLY_A_POINTER"] });
    expect(shellEnv("inherit")).not.toHaveProperty("ONLY_A_NAME");
    expect(shellEnv("inherit")).not.toHaveProperty("ONLY_A_POINTER");
  });

  it("takes the host's lists as they were when the host was set", () => {
    stubHostVars(["MY_AGENT_RULE", "MY_AGENT_TOKEN_PATH"]);
    const names = ["MY_AGENT_RULE"];
    const pointers = ["MY_AGENT_TOKEN_PATH"];
    installHost({ names, pointers });
    names.length = 0;
    pointers.length = 0;
    expect(shellEnv("inherit")).not.toHaveProperty("MY_AGENT_RULE");
    expect(shellEnv("inherit")).not.toHaveProperty("MY_AGENT_TOKEN_PATH");
  });

  it("is what a host binds: its shellEnv drops exactly the federation variables on top", () => {
    stubAll();
    stubHostVars(FEDERATION);
    setEnvAllowlist([...CREDENTIALS, ...FEDERATION].join("\n"));
    const modes = ["restricted", "inherit"] as const;
    installHost({ names: [], pointers: [] });
    const bare = modes.map((mode) => shellEnv(mode));
    installHost(HOST);
    modes.forEach((mode, at) => {
      const bound = shellEnv(mode);
      const dropped = Object.keys(bare[at] ?? {}).filter((name) => !(name in bound));
      expect(dropped.sort(), mode).toEqual([...FEDERATION].sort());
    });
  });
});

describe("isPublishCredentialName, as the module builds it", () => {
  // one name per entry of the list, imported fresh so the pattern tested is the one built now
  const ONE_PER_ENTRY = [
    "GITHUB_TOKEN",
    "GH_TOKEN",
    "GH_ENTERPRISE_TOKEN",
    "GITHUB_ENTERPRISE_TOKEN",
    "GITHUB_PAT",
    "SYSTEM_ACCESSTOKEN",
    "CI_JOB_TOKEN",
    "NPM_TOKEN",
    "NODE_AUTH_TOKEN",
    "YARN_NPM_AUTH_TOKEN",
    "YARN_NPM_AUTH_IDENT",
    "NPM_CONFIG__AUTH",
    "TWINE_PASSWORD",
    "PYPI_TOKEN",
    "UV_PUBLISH_TOKEN",
    "HATCH_INDEX_AUTH",
    "POETRY_PYPI_TOKEN_PYPI",
    "POETRY_HTTP_BASIC_PYPI_PASSWORD",
    "CARGO_REGISTRY_TOKEN",
    "CARGO_REGISTRIES_MY_REGISTRY_TOKEN",
    "GEM_HOST_API_KEY",
    "RUBYGEMS_API_KEY",
  ];

  it("matches every entry whole, in any case, and nothing else", async () => {
    vi.resetModules();
    const fresh = await import("./shellEnv.ts");
    for (const name of ONE_PER_ENTRY) {
      expect(fresh.isPublishCredentialName(name), name).toBe(true);
      expect(fresh.isPublishCredentialName(name.toLowerCase()), name).toBe(true);
      expect(fresh.isPublishCredentialName(`X${name}`), name).toBe(false);
    }
    // the entries that are one exact name, not a family: a longer name is not them
    for (const name of ONE_PER_ENTRY.slice(0, 11)) {
      expect(fresh.isPublishCredentialName(`${name}X`), name).toBe(false);
    }
    for (const name of ["PATH", "HOME", "TF_IN_AUTOMATION", ""]) {
      expect(fresh.isPublishCredentialName(name), name).toBe(false);
    }
  });
});
