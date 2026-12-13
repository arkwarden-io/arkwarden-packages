/**
 * What the host adds to the sandbox, installed once at start-up.
 *
 * The runner (`runner.ts`), the shell's home (`home.ts`) and the egress proxies (`network.ts`)
 * need a few things only the host knows: where its run keeps its files, which of those files the
 * sandboxed command must not change or see, the credential files its own tools read, and the
 * wording of what it tells its users. A host passes them here once, as it installs its logger
 * with `setLogger`, before it starts any sandboxed command:
 *
 * ```ts
 * import { setSandboxHost } from "@arkwarden/sandbox/host";
 * import { credentialCover } from "@arkwarden/sandbox/workspaceCredentials";
 *
 * const cover = credentialCover(["MY_TOOL_TOKEN_FILE"]);
 * setSandboxHost({
 *   label: "my-product",
 *   tempDir: () => process.env.MY_PRODUCT_TEMP_DIR || undefined,
 *   credentialHideCommands: cover.credentialHideCommands,
 * });
 * ```
 *
 * Nothing here has a default that stands in for the host: a sandboxed launch, the shell's home
 * and a proxy's socket directory all throw until a host is set, so a host that forgot cannot get
 * a sandbox without its own credential cover. One host per process, like the logger (see
 * "Process-wide state" in docs/DEVELOPMENT.md).
 *
 * The parameters that replace what used to be product constants are the fields of
 * {@link SandboxHost}: `label` (the product's name in a message), `tempDir` / `requireTempDir`
 * (the run's own temp dir, which the product used to read from its own environment variable),
 * `dataDirs` (the product's own secret store on disk), `sealedPaths` and `hiddenPaths` (the
 * agent harness's assets and private directories), `credentialHideCommands` (the product's
 * credential pointers), `homeCredentialPaths` (the credential files its tools keep in the
 * runner's home) and the message hooks of the shell's network.
 */
import type { RefusalReason } from "./egressProxy.ts";
import type { HomeCredentialPaths } from "./seal.ts";

export interface SandboxHost {
  /**
   * The product's name, as a sandboxed command and its egress proxy print it: the prefix of the
   * error a command's network relay prints when it does not start, and the owner named in a
   * refused tunnel's status line. Printable ASCII: a proxy with any other character in its
   * label does not start, so the shell's network is refused.
   */
  readonly label: string;
  /**
   * The run's temp dir, read each time it is needed (the host may create it after start-up), or
   * undefined when there is none. The shell's home, the background processes' files, a spilled
   * output and the proxies' sockets go under it, and a working directory may be in it.
   */
  tempDir(): string | undefined;
  /**
   * The run's temp dir where one is required (a background process, a spilled output), throwing
   * the host's own error when there is none. Without it a missing temp dir throws a generic one.
   */
  requireTempDir?(): string;
  /**
   * Directories the host keeps secrets in on disk: each is created if it can be and covered with
   * an empty tmpfs in every launch, so the sandboxed command sees nothing in it. Silent when it
   * cannot be made or mounted (a host without the directory has nothing there to hide).
   */
  readonly dataDirs?: readonly string[];
  /**
   * The paths under the run's temp dir that every launch makes read-only, in addition to the
   * runner's own (the git directories, the package-manager shims, the writable directories on
   * PATH, the tool installs and the host's own code): the files a more privileged process of the
   * host runs or reads after a command could have changed them. Called at each launch, when a
   * temp dir is set, before anything else is sealed, so it may create what it returns (a path
   * that does not exist is not sealed). Throwing refuses the launch.
   */
  sealedPaths?(tempDir: string): readonly string[];
  /**
   * The directories under the run's temp dir whose contents no sandboxed command may see (a
   * script there holds a live credential): each is covered with an empty tmpfs in every launch,
   * and a launch that cannot cover one does not start.
   */
  hiddenPaths?(tempDir: string): readonly string[];
  /**
   * The commands that hide every credential file from a sandboxed command: the
   * `credentialHideCommands` of `credentialCover(hostPointers)` (`workspaceCredentials.ts`), with
   * the variables the host's own tools read a credential file's path from. Required.
   */
  credentialHideCommands(
    env: NodeJS.ProcessEnv,
    workspaces: readonly string[],
    mount: string,
  ): string;
  /**
   * The credential directories and files the host's own tools keep under the runner's real
   * home, as paths relative to it (a tool's credential directory, its config file with a token
   * in it), which no generic list can know. Every launch covers them on top of the built-in
   * ones (`homeSealCommands` in `seal.ts`: git's, npm's, pip's, Terraform's, curl's and the
   * cloud CLIs'), exactly the same way: a directory with an empty read-only tmpfs, a file with
   * `/dev/null`, a path that holds or sits inside a workspace left alone, and one that exists
   * but cannot be covered ending the launch. A path that is not inside the home refuses the
   * launch. The built-in ones are covered whatever the host names.
   */
  readonly homeCredentialPaths?: HomeCredentialPaths;
  /**
   * What the host adds, after a space, to the refusal of a command that cannot be held to the
   * allow-list on this runner: how its users opt out. Nothing is added without it.
   */
  readonly networkOptOutHint?: string;
  /**
   * The warning logged once per host and reason when a proxy refuses a tunnel. `host` comes from
   * the request, so the proxy passes it as its refusal records show it (`displayHost`): the
   * hostname, or `(not a hostname)` for anything that is not one.
   */
  egressRefusedMessage?(host: string, reason: RefusalReason): string;
  /** The line logged when the shell's own proxy starts. */
  egressStartedMessage?(hostCount: number): string;
  /** The line logged when a proxy for a narrower allow-list than the shell's starts. */
  scopedEgressStartedMessage?(hostCount: number): string;
  /** The warning logged once when the policy is `open` and a command runs with the host's network. */
  readonly openNetworkMessage?: string;
}

let installed: SandboxHost | undefined;

/** Install the host's part of the sandbox. Call once at start-up, before any sandboxed command. */
export function setSandboxHost(host: SandboxHost): void {
  installed = host;
}

/** The installed host; throws when there is none, so nothing is sandboxed without it. */
export function getSandboxHost(): SandboxHost {
  if (installed === undefined) {
    throw new Error(
      "the sandbox has no host: call setSandboxHost before starting a sandboxed command",
    );
  }
  return installed;
}

/** The run's temp dir where one is required: the host's own error, or a generic one. */
export function requireHostTempDir(): string {
  const host = getSandboxHost();
  if (host.requireTempDir) return host.requireTempDir();
  const dir = host.tempDir();
  if (!dir) throw new Error("the sandbox host has no temp dir for this run");
  return dir;
}

/** Test seam: forget the installed host. */
export function resetSandboxHost(): void {
  installed = undefined;
}
