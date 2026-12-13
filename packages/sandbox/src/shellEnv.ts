import { resolveEnv } from "@arkwarden/core/secrets";
import { hostCredentialEnv } from "./host.ts";
import { credentialCover } from "./workspaceCredentials.ts";

/**
 * The environment of the sandboxed shell and of the lifecycle hooks that run in it.
 *
 * The shell's network allow-list limits WHERE it can connect, not what it can
 * do there: with an authenticated client, an allowed host still takes an upload
 * (a `git push`, a GitHub API write, an `npm publish`, a `twine upload`). So the
 * environment must carry no token that authenticates one. `resolveEnv` already
 * drops secret-bearing names (`*_TOKEN`, `*_PASSWORD`, ...) from both modes, and
 * the restricted mode is an allow-list that never admits them; this is the
 * explicit, tested second layer for the GitHub and package-registry credentials,
 * and it holds even for a name the workflow put on the env allow-list, because
 * such a token and an allowed registry host together are an exfiltration path.
 *
 * Names are matched whole and case-insensitively. Not covered: a credential the
 * agent finds on disk (the runner's `~/.npmrc`, `~/.pypirc`, a git credential
 * helper), which the sandbox's mounts and the file-tool denies are for. The variables that
 * point at such a file (`GOOGLE_APPLICATION_CREDENTIALS`, `AWS_SHARED_CREDENTIALS_FILE`, ...)
 * are dropped here too, and the files themselves are hidden (`workspaceCredentials.ts`).
 * The variables the host's own tools authenticate with go the same way (the installed host's
 * `credentialEnv`, see `host.ts`), and so do the host's own names for a CI token or a
 * credential document: the generic list holds only the names a CI host or registry defines.
 */
const PUBLISH_CREDENTIAL_NAME = new RegExp(
  `^(?:${[
    // GitHub
    "GITHUB_TOKEN",
    "GH_TOKEN",
    "GH_ENTERPRISE_TOKEN",
    "GITHUB_ENTERPRISE_TOKEN",
    "GITHUB_PAT",
    // the other CI hosts' job tokens: Azure Pipelines `System.AccessToken` and GitLab's job token
    "SYSTEM_ACCESSTOKEN",
    "CI_JOB_TOKEN",
    // npm, yarn, pnpm
    "NPM_TOKEN",
    "NODE_AUTH_TOKEN",
    "YARN_NPM_AUTH_TOKEN",
    "YARN_NPM_AUTH_IDENT",
    "NPM_CONFIG_.*AUTH.*",
    // PyPI and Python publishers
    "TWINE_.*",
    "PYPI_.*",
    "UV_PUBLISH_.*",
    "HATCH_INDEX_.*",
    "POETRY_PYPI_TOKEN_.*",
    "POETRY_HTTP_BASIC_.*",
    // other registries the agent might be given
    "CARGO_REGISTRY_TOKEN",
    "CARGO_REGISTRIES_.*_TOKEN",
    "GEM_HOST_API_KEY",
    "RUBYGEMS_API_KEY",
  ].join("|")})$`,
  "i",
);

/** Is `name` a CI-host or package-registry credential the shell must never see? */
export function isPublishCredentialName(name: string): boolean {
  return PUBLISH_CREDENTIAL_NAME.test(name);
}

/**
 * The env for the sandboxed shell and everything run in its sandbox: `resolveEnv(mode)` minus
 * every GitHub and registry credential, every credential pointer (the generic ones and the
 * installed host's), and the host's own credential names. Read from the host set with
 * `setSandboxHost` at each call, so it is the same list the runner's credential cover is made
 * from; throws until a host is set, so no environment is made without the host's names.
 */
export function shellEnv(mode: "inherit" | "restricted"): Record<string, string | undefined> {
  const host = hostCredentialEnv();
  const { isCredentialPointerName } = credentialCover(host.pointers);
  const hostNames = new Set(host.names.map((name) => name.toUpperCase()));
  return Object.fromEntries(
    Object.entries(resolveEnv(mode)).filter(
      ([name]) =>
        !isPublishCredentialName(name) &&
        !isCredentialPointerName(name) &&
        !hostNames.has(name.toUpperCase()),
    ),
  );
}
