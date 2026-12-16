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
 *
 * setSandboxHost({
 *   label: "my-product",
 *   tempDir: () => process.env.MY_PRODUCT_TEMP_DIR || undefined,
 *   credentialEnv: { names: ["MY_TOOL_CLIENT_ID"], pointers: ["MY_TOOL_TOKEN_FILE"] },
 * });
 * ```
 *
 * Nothing here has a default that stands in for the host: a sandboxed launch, the shell's home,
 * the shell's environment and a proxy's socket directory all throw until a host is set. One host
 * per process, like the logger (see "Process-wide state" in docs/DEVELOPMENT.md), and unlike
 * the logger it cannot be replaced: a second, different host throws, so a module that installs
 * its own cannot swap out the first one's credential lists.
 *
 * What the host passes only ever adds to the sandbox. The generic credential cover (the files
 * `CREDENTIAL_POINTER_VARS` point at, the well-known credential files in the workspaces, the
 * home's credential directories) is applied by the runner itself on every launch; the host
 * names the variables its own tools read on top (`credentialEnv`), once, and both the shell's
 * environment (`shellEnv`) and the cover are derived from that one list.
 *
 * The parameters that replace what used to be product constants are the fields of
 * {@link SandboxHost}: `label` (the product's name in a message), `tempDir` / `requireTempDir`
 * (the run's own temp dir, which the product used to read from its own environment variable),
 * `dataDirs` (the product's own secret store on disk), `sealedPaths` and `hiddenPaths` (the
 * agent harness's assets and private directories), `credentialEnv` (the product's credential
 * variables and pointers), `homeCredentialPaths` (the credential files its tools keep in the
 * runner's home) and the message hooks of the shell's network.
 */
import type { RefusalReason } from "./egressProxy.ts";
import type { HomeCredentialPaths } from "./seal.ts";

/**
 * The credential variables a host adds to the sandbox's own lists: the ones its tools read,
 * which no generic list can know (a model provider's federation ids, the path of the token
 * file it exchanges, a credential document under a name the shared secret patterns do not
 * recognise, such as a `*_JSON` service-account key). Both are matched whole and
 * case-insensitively, and both only add: the generic lists always apply.
 */
export interface HostCredentialEnv {
  /** Variables dropped from every sandboxed environment. */
  readonly names: readonly string[];
  /**
   * Variables whose value is the path of a credential file or directory: dropped too, and
   * what they point at is hidden from every sandboxed command (`credentialCover`), after the
   * generic `CREDENTIAL_POINTER_VARS`. Not repeated in `names`.
   */
  readonly pointers: readonly string[];
}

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
   * The credential variables the host's own tools read (see {@link HostCredentialEnv}).
   * Required, so a host cannot leave them out by omission; `{ names: [], pointers: [] }` is a
   * host with none. They are copied when the host is set, so a later change to the arrays
   * changes nothing.
   */
  readonly credentialEnv: HostCredentialEnv;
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
   * Credential files outside the runner's home that its own tools or runner keep, as absolute
   * paths (a runner registration kept somewhere the sandbox cannot find from the runner's own
   * variables). Every launch covers them with `/dev/null` on top of the registration files it
   * finds itself (`.runner`, `.credentials` and `.credentials_rsaparams` in the runner's install
   * directory, found from `RUNNER_TEMP` and the other runner variables, the runner's own node
   * binary and the home's runner directories), and the same rules apply: one that exists and
   * cannot be covered ends the launch, and one covered at the first launch must still be where it
   * was. A path that is not absolute refuses the launch.
   */
  readonly runnerCredentialFiles?: readonly string[];
  /**
   * Refuse to run any command unsandboxed. Off by default: a CI the sandbox does not recognise
   * (Jenkins, CodeBuild, TeamCity and the like; see `isCiRun`) runs commands as plain `bash`
   * with a warning. With `true` the sandbox is applied wherever it can be, whatever the CI, and
   * a runner that cannot give it (no `unshare` or `sudo unshare`, or a root user) refuses the
   * command with an error that names this option, instead of running it unsandboxed. A host
   * exposes it as a workflow input or an environment variable of its own and passes the boolean;
   * anything else than `true` or `false` refuses `setSandboxHost`.
   */
  readonly requireSandbox?: boolean;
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
/** The installed host's `credentialEnv`, as it was when the host was set. */
let installedCredentials: HostCredentialEnv | undefined;

/** `list` copied and frozen, or a throw naming `field` when it is not a list of names. */
function names(list: unknown, field: string): readonly string[] {
  if (!Array.isArray(list) || !list.every((name) => typeof name === "string")) {
    throw new Error(`the sandbox host's credentialEnv.${field} is not a list of variable names`);
  }
  return Object.freeze([...list]);
}

/**
 * Install the host's part of the sandbox. Call once at start-up, before any sandboxed command.
 * Setting the same host object again does nothing (a module that installs it may be reached
 * twice); setting a different one throws and keeps the first, since a host that could be
 * replaced could be replaced with one that hides less. An equal copy is a different host.
 */
export function setSandboxHost(host: SandboxHost): void {
  if (installed !== undefined) {
    if (host === installed) return;
    throw new Error(
      "the sandbox already has a host: setSandboxHost may be called once per process",
    );
  }
  // a caller the types did not hold may have left it out: refused below, never defaulted
  const given: Partial<HostCredentialEnv> = host.credentialEnv ?? {};
  const credentials: HostCredentialEnv = Object.freeze({
    names: names(given.names, "names"),
    pointers: names(given.pointers, "pointers"),
  });
  // a string that says "false" must not read as set, or unset: it is a mistake, not a choice
  if (host.requireSandbox !== undefined && typeof host.requireSandbox !== "boolean") {
    throw new Error("the sandbox host's requireSandbox must be true or false");
  }
  installed = host;
  installedCredentials = credentials;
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

/**
 * The installed host's credential variables, as they were when it was set; throws when there is
 * no host. The one list both the shell's environment and the credential cover are made from.
 */
export function hostCredentialEnv(): HostCredentialEnv {
  getSandboxHost();
  return installedCredentials as HostCredentialEnv;
}

/**
 * Forget the installed host, so the next `setSandboxHost` may set another. For tests only: a
 * host calls `setSandboxHost` once and never this.
 */
export function resetSandboxHost(): void {
  installed = undefined;
  installedCredentials = undefined;
}
